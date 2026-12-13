<?php
/*
 * e107 website system
 *
 * Copyright (C) 2008-2015 e107 Inc (e107.org)
 * Released under the terms and conditions of the
 * GNU General Public License (http://www.gnu.org/licenses/gpl.txt)
 *
 * HugeRTE WYSIWYG editor plugin - admin settings.
 */
require_once(__DIR__.'/../../class2.php');
if (!getperms('P') || !e107::isInstalled('hugerte'))
{
	e107::redirect('admin');
	exit();
}

$result = e107::lan('hugerte', true);


	class hugerte_admin extends e_admin_dispatcher
	{

		protected $modes = array(
			'main'	=> array(
				'controller' 	=> 'hugerte_ui',
				'path' 			=> null,
				'ui' 			=> 'hugerte_ui_form',
				'uipath' 		=> null
			),
		);


		protected $adminMenu = array(

			'main/prefs' 		=> array('caption'=> LAN_PREFS, 'perm' => 'P'),
			 'main/preview'		=> array('caption'=> LAN_PREVIEW, 'perm' => 'P', 'icon'=>'fa-eye')
		);

		protected $adminMenuAliases = array(
			'main/edit'	=> 'main/list'
		);

		protected $menuTitle = 'HugeRTE';
	}



	class hugerte_ui extends e_admin_ui
	{

		protected $pluginTitle		= 'HugeRTE';
		protected $pluginName		= 'hugerte';

		// The AI API key is a secret: it is never printed on the settings
		// page. The field shows this mask instead; posting the mask back
		// means "keep the stored key", clearing the field removes it.
		const API_KEY_MASK = '****************';




		protected $prefs = array(
			'paste_as_text'		    => array('title' => HUGERTE_ALAN_1, 'type'=>'boolean', 'data' => 'int','help'=> ''),
			'browser_spellcheck'    => array('title' => HUGERTE_ALAN_2, 'type'=>'boolean', 'data' => 'int','help'=> HUGERTE_ALAN_3),
			'visualblocks'          => array('title' => HUGERTE_ALAN_4, 'type'=>'boolean', 'data' => 'int','help'=> HUGERTE_ALAN_5),
			'use_theme_style'       => array('title' => HUGERTE_ALAN_7, 'type'=>'boolean', 'data' => 'int','help'=> HUGERTE_ALAN_8),
			'code_highlight_class'  => array('title' => HUGERTE_ALAN_6, 'type'=>'text', 'data' => 'str','help'=> ''),
			'ai_enabled'            => array('title' => HUGERTE_ALAN_9,  'type'=>'boolean',  'data' => 'int','help'=> HUGERTE_ALAN_10),
			'ai_endpoint'           => array('title' => HUGERTE_ALAN_11, 'type'=>'text',     'data' => 'str','help'=> HUGERTE_ALAN_12),
			'ai_model'              => array('title' => HUGERTE_ALAN_13, 'type'=>'text',     'data' => 'str','help'=> HUGERTE_ALAN_14),
			'ai_api_key'            => array('title' => HUGERTE_ALAN_17, 'type'=>'text',     'data' => 'str','help'=> HUGERTE_ALAN_18),
			'ai_system'             => array('title' => HUGERTE_ALAN_15, 'type'=>'textarea', 'data' => 'str','help'=> HUGERTE_ALAN_16),
			'download_enabled'      => array('title' => HUGERTE_ALAN_19, 'type'=>'boolean',  'data' => 'int','help'=> HUGERTE_ALAN_20),
		);


		function previewPage()
		{
			e107::wysiwyg(true);
			return e107::getForm()->bbarea('preview');

		}


		/**
		 * Prefs save hook (e_admin_ui::PrefsSaveTrigger).
		 *
		 * The API key field never contains the real key, so a posted value
		 * of exactly the mask means "unchanged" - keep whatever is stored.
		 * An empty field means the admin removed the key on purpose.
		 * Anything else is a new key and is stored as typed.
		 */
		public function beforePrefsSave($new_data, $old_data)
		{
			if(isset($new_data['ai_api_key']))
			{
				$new_data['ai_api_key'] = trim((string) $new_data['ai_api_key']);

				if($new_data['ai_api_key'] === self::API_KEY_MASK)
				{
					// Keep the stored key. Read it from the same pref source
					// the proxy and getSettings() use, never from the posted
					// form (which only ever contains the mask).
					$prefs  = e107::pref('hugerte');
					$stored = trim((string) varset($prefs['ai_api_key'], ''));
					if($stored !== '')
					{
						$new_data['ai_api_key'] = $stored;
					}
					else
					{
						// Nothing stored, mask posted anyway: leave it empty.
						$new_data['ai_api_key'] = '';
					}
				}
			}
			return $new_data;
		}
	}


	class hugerte_ui_form extends e_admin_form_ui
	{

		/**
		 * Settings page render hook: swap the stored API key for the mask
		 * in the rendered HTML, so no admin who can open this page can read
		 * it (view-source included). The proxy (plugins/ai/ai.php) reads the
		 * real key server-side only.
		 */
		public function getSettings()
		{
			$html = parent::getSettings();

			$prefs = e107::pref('hugerte');
			$key   = trim((string) varset($prefs['ai_api_key'], ''));

			if($key !== '')
			{
				// Cover both a raw and an HTML-escaped value attribute.
				$html = str_replace(
					array($key, htmlspecialchars($key, ENT_QUOTES)),
					hugerte_ui::API_KEY_MASK,
					$html
				);
			}

			return $html;
		}
	}


new hugerte_admin();

require_once(e_ADMIN."auth.php");
e107::getAdminUI()->runPage();
require_once(e_ADMIN."footer.php");
