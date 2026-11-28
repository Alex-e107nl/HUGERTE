<?php
/**
 * @file
 * Addon file for extending e_parser.
 *
 * HugeRTE WYSIWYG editor plugin - server-side content conversion.
 *
 * TinyMCE 4 (the old plugin) did its bbcode<->html bridging client-side via
 * AJAX (BeforeSetContent / PostProcess). Those events still fire in HugeRTE,
 * but the bridging deliberately happens server-side here instead: one
 * deterministic PHP conversion per form load and per save, with no client
 * AJAX round-trip and no dependence on event order or browser state.
 *
 *  - toWYSIWYG(): DB -> editor.  Called by form_handler::bbarea() before the
 *    textarea is rendered. Runs the same core conversion the front end uses,
 *    so stored content arrives as the raw HTML the editor edits: the
 *    [html]...[/html] wrapper (what the bundled TinyMCE 4 saves, with Media
 *    Manager pictures as embedded [img] bbcode) is stripped and the embedded
 *    bbcodes become HTML; plain bbcode / text is fully converted.
 *  - toDB():      editor -> DB.  Called by e_parse::toDB() when a model saves a
 *    string field. Stores the editor's HTML unwrapped (the front end's
 *    isHtml() check renders it as HTML), strips the empty <p> tags that
 *    accumulate on every save/reopen cycle, and stores italic as <i>.
 *
 * Only active for post_html users (the editor only renders for them) and only
 * when hugerte is the selected WYSIWYG editor, so it never interferes with the
 * bbcode fallback or any other editor.
 */

if (!defined('e107_INIT'))
{
	exit;
}

/**
 * Class hugerte_parse.
 */
class hugerte_parse
{

	/**
	 * Whether HugeRTE is the currently selected WYSIWYG editor.
	 *
	 * Stateful-free mirror of e107::wysiwyg() resolution: the site 'wysiwyg'
	 * pref must be on and the first key of the 'wysiwyg_list' pref (the active
	 * editor) must be 'hugerte'. Reading the pref directly (instead of
	 * e107::wysiwyg(null, true)) avoids the static-cache pitfall on fresh POST
	 * save requests, where e107::wysiwyg() may not yet have been called with a
	 * value.
	 *
	 * @return bool
	 */
	private function hugerteIsInUse()
	{
		if (e107::getPref('wysiwyg', false) != true)
		{
			return false;
		}

		$default = e107::isInstalled('tinymce4') ? array('tinymce4' => 'TinyMce4') : array();
		$availEditors = e107::getPref('wysiwyg_list', $default);

		if (empty($availEditors))
		{
			return false;
		}

		$active = reset(array_keys($availEditors));

		return ($active === 'hugerte');
	}

	/**
	 * Whether the current user may post raw HTML (the editor only renders then).
	 *
	 * The same check form_handler::bbarea() performs around its toWYSIWYG()
	 * call, with the core's own default for a missing pref.
	 *
	 * @return bool
	 */
	private function userPostsHtml()
	{
		return check_class(e107::getConfig()->get('post_html', e_UC_MAINADMIN));
	}

	/**
	 * Frontend display. The [html]...[/html] wrapper is handled by the core
	 * bbcode system, so there is nothing to do here.
	 *
	 * @param string $text
	 * @param string $context
	 * @return string
	 */
	function toHtml($text, $context = '')
	{
		return $text;
	}

	/**
	 * DB -> editor. Convert stored content into the HTML the editor edits.
	 *
	 * IMPORTANT: form_handler::bbarea() passes the value through
	 * asElementContent() BEFORE calling toWYSIWYG(). That method encodes
	 * &, < and > as &amp; &lt; &gt; so the value is safe inside a <textarea>.
	 * We must decode first to inspect the real content, then re-encode the
	 * result for safe textarea output (the browser decodes entities in
	 * textarea RCDATA, so the editor receives the original HTML).
	 *
	 * @param string $text   HTML-encoded stored field value.
	 * @param array  $param  'field' => field name.
	 * @return string  HTML-encoded content safe for textarea output.
	 */
	function toWYSIWYG($text, $param = array())
	{
		if (!$this->hugerteIsInUse() || !$this->userPostsHtml())
		{
			return $text;
		}

		$tp = e107::getParser();

		// Decode the asElementContent() encoding to inspect the real content.
		$content = htmlspecialchars_decode($text, ENT_QUOTES);

		// HTML content, stored either unwrapped (what this plugin's toDB()
		// saves) or wrapped in [html]...[/html] (what the bundled TinyMCE 4
		// saves, with Media Manager pictures as embedded [img] bbcode).
		// isHtml() is true for both forms, so one branch covers them.
		if ($tp->isHtml($content) === true)
		{
			// Run the same core conversion the front end uses on display: the
			// [html] wrapper is stripped, embedded bbcodes such as [img]
			// become HTML and {e_*} constants resolve. isHtml content is
			// converted with the nobreak flag, so real HTML tags are not
			// mangled - verified byte-identical for content this plugin
			// itself saves. Returning the content as-is would leave the
			// embedded [img] bbcode as raw text in the editor.
			$content = $tp->toHTML($content, true, 'WYSIWYG');
			$content = str_replace(array('<!-- bbcode-html-start -->', '<!-- bbcode-html-end -->', '[html]', '[/html]'), '', $content);
			$content = $tp->parseBBTags($content, true); // parse the <bbcode> tag so we see the HTML equivalent while editing
			$content = e107::getBB()->parseBBCodes($content);
			$content = $this->convertGlyphs($content);
			$content = str_replace('{e_BASE}', e_HTTP, $content);
			$content = preg_replace('/<!--(.*)-->/Uis', '', $content);
			if ($content === '' || $content === null)
			{
				$content = '&nbsp;';
			}
			return $this->encodeForTextarea($content);
		}

		// Content is BBCode / plain text — run the full conversion pipeline.
		$content = nl2br($content, true);
		$content = $tp->toHTML($content, true, 'WYSIWYG');
		$content = str_replace('{e_BASE}', e_HTTP, $content);
		$content = $tp->parseBBTags($content, true);
		$content = e107::getBB()->parseBBCodes($content);
		$content = $this->convertGlyphs($content);
		$content = htmlspecialchars_decode($content);
		$content = preg_replace('/<!--(.*)-->/Uis', '', $content);
		if ($content === '' || $content === null)
		{
			$content = '&nbsp;';
		}
		return $this->encodeForTextarea($content);
	}

	/**
	 * Convert [glyph] and [icon] bbcode to Font Awesome HTML.
	 *
	 * The core e107 parser does not handle these in WYSIWYG mode - they are
	 * normally resolved at front-end render time. In the editor we need the
	 * actual markup so the icon is visible while editing. Same conversion as
	 * plugins/e107/parser.php.
	 *
	 * @param string $text
	 * @return string
	 */
	private function convertGlyphs($text)
	{
		$tp = e107::getParser();

		return preg_replace_callback('/\[(glyph|icon)\]([^\[\]]+)\[\/\1\]/', function ($m) use ($tp) {
			$glyphName = $m[2];
			if (substr($glyphName, -6) !== '.glyph')
			{
				$glyphName .= '.glyph';
			}
			$result = $tp->toGlyph($glyphName, '');
			return ($result !== false && $result !== '') ? $result : $m[0];
		}, $text);
	}

	/**
	 * Encode content for safe output inside a <textarea> element.
	 * Mirrors form_handler::asElementContent() — the browser decodes these
	 * entities when reading the textarea RCDATA, so the WYSIWYG editor
	 * receives the original HTML.
	 *
	 * @param string $content
	 * @return string
	 */
	private function encodeForTextarea($content)
	{
		return str_replace(array('&', '<', '>'), array('&amp;', '&lt;', '&gt;'), $content);
	}

	/**
	 * Editor -> DB. Clean up the editor's raw HTML for storage.
	 *
	 * The HTML is stored unwrapped on purpose: the front end's isHtml() check
	 * renders unwrapped HTML as HTML, so no [html]...[/html] wrapper is needed.
	 *
	 * @param string $text   Sanitized HTML from the editor.
	 * @param array  $param  'type' => input type, 'field' => field name,
	 *                       'nostrip' => bool, 'noencode' => bool.
	 * @return string
	 */
	function toDB($text, $param = array())
	{
		if (!$this->hugerteIsInUse() || !$this->userPostsHtml())
		{
			return $text;
		}

		// Strip empty <p> variants that accumulate from TinyMCE 6/7's forced
		// root-block behaviour. Each save/reopen cycle adds another
		// <p>&nbsp;</p> because the editor ensures the body ends with a block
		// element for cursor placement. Without this cleanup the tags grow
		// unbounded (61+ observed after a handful of edits). The /u flag makes
		// \s also match a literal U+00A0 no-break space, the blank-paragraph
		// filler the bundled TinyMCE 4 stores, in case the editor passes it
		// through.
		$text = preg_replace('/<p[^>]*>\s*(?:&nbsp;|<br\s*\/?>)?\s*<\/p>\s*/iu', '', $text);

		// Convert <em> to <i> (user preference: italic = <i> not <em>).
		// TinyMCE 6/7 schema aliases <i> to <em> during parse AND the
		// serializer normalizes <i> back to <em>. Client-side conversion
		// (getContent override, BeforeGetContent) is unreliable due to
		// browser caching and TinyMCE internal code paths. This server-side
		// conversion is the guaranteed fix: it runs on every save, after
		// cleanHtml() has already processed the content.
		$text = preg_replace('/<em(\s[^>]*)?\/?>/i', '<i$1>', $text);
		$text = preg_replace('/<\/em>/i', '</i>', $text);

		return $text;
	}

}
