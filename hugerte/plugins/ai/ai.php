<?php
/*
 * e107 website system
 *
 * Copyright (C) e107 Inc (e107.org)
 * Released under the terms and conditions of the
 * GNU General Public License (http://www.gnu.org/licenses/gpl.txt)
 */

if(empty($_GET['mode']) && !defined('TINYMCE_DEBUG') && !defined('TINYMCE_UNIT_TEST'))
{
	header('Content-Length: 0');
	exit;
}

if(!defined('TINYMCE_DEBUG') && !defined('TINYMCE_UNIT_TEST'))
{
	$_E107['no_online'] = true;
	$_E107['no_menus'] = true;
	$_E107['no_forceuserupdate'] = true;
	$_E107['no_maintenance'] = true;
	$_E107['minimal'] = true;

	require_once(__DIR__."/../../../../class2.php");
	require_once(__DIR__."/../../wysiwyg_class.php");

	if(!wysiwyg::isAllowed())
	{
		http_response_code(403);
		header('Content-Length: 0');
		exit;
	}
}

/**
 * AI assistant proxy for the HugeRTE editor.
 *
 * The editor's AI sidebar (plugins/ai/plugin.js) talks to THIS endpoint -
 * same origin, so no CORS and no mixed content, in the admin and on the
 * front end alike. This endpoint forwards to the local OpenAI-compatible
 * server configured in the admin settings (hugerte prefs):
 *   - Ollama:     http://127.0.0.1:11434/v1
 *   - LM Studio:  http://127.0.0.1:1234/v1
 *
 * Both servers expose the same OpenAI-compatible API (/models and
 * /chat/completions), so one code path covers both.
 *
 * Modes (GET 'mode' parameter):
 *   - models: list installed models  (GET  <endpoint>/models).
 *   - chat:   one chat completion    (POST JSON {model, messages}).
 *             The admin-managed system prompt is prepended server-side;
 *             'system' messages sent by the client are ignored.
 *
 * The target URL comes ONLY from the admin settings, never from the
 * request, and the endpoint is only reachable by users who may post HTML
 * (see wysiwyg::isAllowed()).
 */
class e107HugerteAi
{
	const CONNECT_TIMEOUT = 10;
	const READ_TIMEOUT    = 240;	// local LLMs can take a while to think

	protected $endpoint = '';
	protected $apiKey   = '';
	protected $pref = array();

	function __construct()
	{
		$this->pref     = e107::pref('hugerte');
		$this->endpoint = rtrim((string) varset($this->pref['ai_endpoint'], 'http://127.0.0.1:11434/v1'), '/');
		// Optional API key (subscription APIs, or an authenticated LM Studio
		// server). Server-side only: it is sent to the AI server as a Bearer
		// token and never leaves the server towards the browser.
		$this->apiKey   = trim((string) varset($this->pref['ai_api_key'], ''));

		header('Content-Type: application/json; charset=utf-8');
		header('Cache-Control: no-store');

		$mode = isset($_GET['mode']) ? $_GET['mode'] : 'models';
		if($mode === 'chat')
		{
			$this->chat();
		}
		elseif($mode === 'models')
		{
			$this->models();
		}
		else
		{
			$this->fail('Unknown mode', 400);
		}
	}


	/**
	 * JSON error response + exit.
	 *
	 * @param string $msg human readable error (shown in the sidebar)
	 * @param int    $code HTTP status
	 * @return never
	 */
	protected function fail($msg, $code = 502)
	{
		if(!headers_sent())
		{
			http_response_code($code);
		}
		echo json_encode(array('ok' => false, 'error' => $msg));
		exit;
	}


	/**
	 * One request to the configured AI server.
	 *
	 * @param string     $path    e.g. '/models'
	 * @param string|null $payload JSON body (POST) or null (GET)
	 * @return array{code:int, body:string}
	 */
	protected function request($path, $payload = null)
	{
		$ch = curl_init($this->endpoint . $path);
		curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
		curl_setopt($ch, CURLOPT_CONNECTTIMEOUT, self::CONNECT_TIMEOUT);
		curl_setopt($ch, CURLOPT_TIMEOUT, self::READ_TIMEOUT);
		$headers = array('Content-Type: application/json');
		if($this->apiKey !== '')
		{
			$headers[] = 'Authorization: Bearer ' . $this->apiKey;
		}
		curl_setopt($ch, CURLOPT_HTTPHEADER, $headers);
		if($payload !== null)
		{
			curl_setopt($ch, CURLOPT_POST, true);
			curl_setopt($ch, CURLOPT_POSTFIELDS, $payload);
		}
		$body = curl_exec($ch);
		$err  = curl_error($ch);
		$code = curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
		curl_close($ch);

		if($body === false)
		{
			$this->fail('AI-server niet bereikbaar (' . $err . ')', 502);
		}

		return array('code' => (int) $code, 'body' => $body);
	}


	/**
	 * GET mode=models - list installed models.
	 */
	protected function models()
	{
		$res  = $this->request('/models');
		$data = json_decode($res['body'], true);

		if($res['code'] !== 200 || !is_array($data) || empty($data['data']))
		{
			$this->fail('AI-server fout (HTTP ' . $res['code'] . ')', 502);
		}

		$models = array();
		foreach($data['data'] as $m)
		{
			if(is_array($m) && !empty($m['id']))
			{
				$models[] = (string) $m['id'];
			}
		}

		echo json_encode(array('ok' => true, 'models' => $models));
	}


	/**
	 * POST mode=chat - one chat completion.
	 *
	 * Body: {"model": "id", "messages": [{"role":"user|assistant","content":"..."}]}
	 */
	protected function chat()
	{
		// Local LLM inference can outlive the default PHP timeout.
		@set_time_limit(300);

		$body = file_get_contents('php://input');
		$in   = json_decode((string) $body, true);
		if(!is_array($in))
		{
			$in = $_POST;	// CLI / form fallback
		}

		$model = (string) varset($in['model'], '');
		// Ollama model names include a tag colon (e.g. "llama3.2:latest"),
		// LM Studio ids use slashes (e.g. "qwen/qwen3.8-27b").
		if($model === '' || preg_match('/^[a-zA-Z0-9._\-:\/]{1,200}$/', $model) !== 1)
		{
			$this->fail('Ongeldig model', 400);
		}

		// Sanitize the history: user/assistant only, bounded size.
		$raw  = varset($in['messages'], array());
		$msgs = array();
		if(is_array($raw))
		{
			$total = 0;
			foreach($raw as $m)
			{
				if(!is_array($m))
				{
					continue;
				}
				$role    = varset($m['role'], '');
				$content = (string) varset($m['content'], '');
				// The system prompt is admin-managed: client 'system' is dropped.
				if($role !== 'user' && $role !== 'assistant')
				{
					continue;
				}
				if($content === '' || strlen($content) > 20000)
				{
					continue;
				}
				$msgs[]  = array('role' => $role, 'content' => $content);
				$total  += strlen($content);
				if(count($msgs) >= 50 || $total > 200000)
				{
					break;
				}
			}
		}

		if(empty($msgs) || end($msgs)['role'] !== 'user')
		{
			$this->fail('Stuur eerst een bericht', 400);
		}

		// Admin-managed system prompt, prepended server-side. The varset()
		// default mirrors the plugin.xml <pluginPrefs> default.
		$system = trim((string) varset($this->pref['ai_system'], 'Je bent een hulpvolle schrijvingsassistent. Antwoord in dezelfde taal als de vraag van de gebruiker.'));
		if($system !== '')
		{
			array_unshift($msgs, array('role' => 'system', 'content' => $system));
		}

		$payload = json_encode(array(
			'model'       => $model,
			'messages'    => $msgs,
			'temperature' => 0.7,
			'stream'      => false,
		));

		$res  = $this->request('/chat/completions', $payload);
		$data = json_decode($res['body'], true);

		if($res['code'] !== 200 || empty($data['choices'][0]['message']['content']))
		{
			$err = (is_array($data) && !empty($data['error']['message']))
				? (string) $data['error']['message']
				: 'AI-server fout (HTTP ' . $res['code'] . ')';
			$this->fail($err, 502);
		}

		echo json_encode(array('ok' => true, 'content' => $data['choices'][0]['message']['content']));
	}
}

new e107HugerteAi();
