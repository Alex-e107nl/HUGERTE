/**
 * e107 external plugin for HugeRTE - AI assistant sidebar.
 *
 * Registers the "AI" toolbar button (id: hugerte-ai). Clicking it opens a
 * chat sidebar docked inside the editing area (right side, right below the
 * toolbar buttons), connected to the local
 * OpenAI-compatible AI server configured in the admin settings:
 *   - Ollama:     http://127.0.0.1:11434/v1
 *   - LM Studio:  http://127.0.0.1:1234/v1
 *
 * The sidebar talks to the SAME-ORIGIN proxy plugins/ai/ai.php (URL passed
 * via window.__hugerte_ai by wysiwyg_class.php) - no CORS, no mixed
 * content, in the admin and on the front end alike. When the local server
 * is not running (e.g. on the road) the sidebar shows an offline state;
 * the rest of the editor keeps working.
 *
 * The system prompt and the target endpoint stay server-side (the proxy
 * reads the admin prefs); this file only sends user/assistant history.
 * Model answers are rendered with textContent (XSS-safe) and inserted
 * into the editor as escaped HTML with <p> paragraphs.
 *
 * UI strings are Dutch (site language).
 */
(function () {

	'use strict';

	// Feature switch + proxy URL, emitted by wysiwyg_class.php only when
	// the AI feature is enabled in the admin settings.
	if (typeof window.__hugerte_ai === 'undefined' || !window.__hugerte_ai.api) {
		return;
	}

	var API  = window.__hugerte_ai.api;
	var PREF = (typeof window.__hugerte_ai.model === 'string') ? window.__hugerte_ai.model : '';
	var STYLE_ID = 'hugerte-ai-style';


	// ----------------------------------------------------------------------
	// Panel styles - every selector is scoped under .tox: the oxide skin
	// ships a reset rule `.tox :not(svg):not(rect)` (specificity 0,1,2)
	// that forces position:static / width:auto / padding:0 / background:0 0
	// on every element inside the editor; a bare .hugerte-ai selector
	// (0,1,0) loses to it, which made the panel render as a full-width
	// strip at the bottom of the editor instead of a right sidebar.
	// Day/night via the .hugerte-ai--dark class; the class
	// follows <html data-bs-theme>, same source as the e107 plugin's skin
	// swap, with window.__hugerte_dark as the initial front-end fallback).
	// ----------------------------------------------------------------------
	var CSS = [
		'.tox .hugerte-ai{position:absolute;top:0;right:0;bottom:0;width:340px;max-width:100%;',
		'display:flex;flex-direction:column;transform:translateX(103%);visibility:hidden;pointer-events:none;',
		'transition:transform .25s ease,visibility 0s linear .25s;',
		'z-index:30;background:#fff;color:#222;border-left:1px solid #ccc;box-shadow:-4px 0 12px rgba(0,0,0,.15);',
		'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;}',
		'.tox .hugerte-ai--open{transform:translateX(0);visibility:visible;pointer-events:auto;transition:transform .25s ease;margin: 2px 2px 2px 0px;}',
		'.tox .hugerte-ai__head{display:flex;align-items:center;gap:8px;padding:8px 10px;border-bottom:1px solid #ddd;}',
		'.tox .hugerte-ai__title{font-weight:700;}',
		'.tox .hugerte-ai__dot{width:9px;height:9px;border-radius:50%;background:#e0a800;flex:none;}',
		'.tox .hugerte-ai__dot--ok{background:#2e9e44;}',
		'.tox .hugerte-ai__dot--err{background:#d64545;}',
		'.tox .hugerte-ai__status{font-size:12px;color:#666;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
		'.tox .hugerte-ai__close{border:0;background:transparent;font-size:20px;line-height:1;cursor:pointer;color:#666;padding:0 4px;}',
		'.tox .hugerte-ai__models{padding:8px 10px 0;}',
		// Model dropdown: custom chevron (the skin reset kills the native
		// arrow), roomy padding, vertically centred label text.
		'.tox .hugerte-ai__select{width:100%;font-size:13px;line-height:1.4;box-sizing:border-box;',
		'padding:6px 30px 6px 10px;border-radius:6px;cursor:pointer;',
		'appearance:none;-webkit-appearance:none;-moz-appearance:none;',
		'background-image:url(\'data:image/svg+xml;charset=utf-8,%3Csvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 6"%3E%3Cpath d="M1 1l4 4 4-4" fill="none" stroke="%23666" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/%3E%3C/svg%3E\');',
		'background-repeat:no-repeat;background-position:right 10px center;background-size:10px 6px;}',
		'.tox .hugerte-ai__offline{display:none;margin:8px 10px 0;padding:8px;font-size:12px;background:#fdecec;color:#a33;',
		'border:1px solid #f5c2c2;border-radius:4px;}',
		'.tox .hugerte-ai__retry{margin-left:8px;border-radius:6px;}',
		'.tox .hugerte-ai__chat{flex:1;min-height:0;overflow-y:auto;padding:10px;display:flex;flex-direction:column;gap:8px;}',
		'.tox .hugerte-ai__bubble{max-width:92%;padding:8px 10px;border-radius:8px;font-size:13px;line-height:1.45;word-wrap:break-word;}',
		'.tox .hugerte-ai__bubble--user{align-self:flex-end;background:#e7f1fd;}',
		'.tox .hugerte-ai__bubble--ai{align-self:flex-start;background:#f2f2f2;}',
		'.tox .hugerte-ai__txt{white-space:pre-wrap;}',
		'.tox .hugerte-ai__thinking{color:#777;font-style:italic;}',
		'.tox .hugerte-ai__error{color:#a33;}',
		'.tox .hugerte-ai__actions{margin-top:6px;display:flex;gap:6px;}',
		'.tox .hugerte-ai__actions button{font-size:11px;padding:2px 8px;cursor:pointer;border-radius:6px;}',
		'.tox .hugerte-ai__input{padding:8px 10px 0;}',
		'.tox .hugerte-ai__text{width:100%;box-sizing:border-box;resize:none;min-height:60px;font-family:inherit;font-size:13px;padding:8px 10px;border-radius:6px;}',
		'.tox .hugerte-ai__btns{display:flex;justify-content:space-between;gap:6px;margin-top:6px;margin-bottom:6px;}',
		'.tox .hugerte-ai__btns button{cursor:pointer;padding:5px 12px;font-size:13px;border-radius:6px;}',
		// Explicit input/button colors: the skin reset strips background and
		// border from every element inside the editor, so each theme must
		// set them itself or the fields become invisible (day mode).
		// background-COLOR (not the shorthand) so the select's chevron image survives.
		'.tox .hugerte-ai__select,.tox .hugerte-ai__text{background-color:#fff;color:#222;border:1px solid #bbb;}',
		'.tox .hugerte-ai__btns button,.tox .hugerte-ai__retry{background:#f2f2f2;color:#222;border:1px solid #bbb;}',
		/* night */
		'.tox .hugerte-ai--dark{background:#1e2126;color:#ddd;border-left-color:#3a3f47;box-shadow:-4px 0 12px rgba(0,0,0,.5);}',
		'.tox .hugerte-ai--dark .hugerte-ai__head{border-bottom-color:#3a3f47;}',
		'.tox .hugerte-ai--dark .hugerte-ai__status{color:#999;}',
		'.tox .hugerte-ai--dark .hugerte-ai__close{color:#999;}',
		'.tox .hugerte-ai--dark .hugerte-ai__offline{background:#3a2222;color:#e8a0a0;border-color:#5a3333;}',
		'.tox .hugerte-ai--dark .hugerte-ai__bubble--user{background:#27435f;}',
		'.tox .hugerte-ai--dark .hugerte-ai__bubble--ai{background:#2a2e34;}',
		'.tox .hugerte-ai--dark .hugerte-ai__thinking{color:#888;}',
		'.tox .hugerte-ai--dark .hugerte-ai__error{color:#e8a0a0;}',
		'.tox .hugerte-ai--dark select,.tox .hugerte-ai--dark textarea{background-color:#16181c;color:#ddd;border:1px solid #3a3f47;}',
		// lighter chevron on the dark dropdown
		'.tox .hugerte-ai--dark .hugerte-ai__select{background-image:url(\'data:image/svg+xml;charset=utf-8,%3Csvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 6"%3E%3Cpath d="M1 1l4 4 4-4" fill="none" stroke="%23999" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/%3E%3C/svg%3E\');}',
		'.tox .hugerte-ai--dark .hugerte-ai__btns button,.tox .hugerte-ai--dark .hugerte-ai__retry{background:#2a2e34;color:#ddd;border:1px solid #3a3f47;}'
	].join('');


	hugerte.PluginManager.add('ai', function (editor) {

		// ------------------------------------------------------------------
		// state
		// ------------------------------------------------------------------
		var currentModel = '';
		var history = [];	// [{role:'user'|'assistant', content:string}]
		var panel = null;
		var isOpen = false;
		var busy = false;
		var modelsLoading = false;
		var themeWatcher = null;

		var elDot, elStatus, elSelect, elOffline, elChat, elInput, elSend, elSel;

		// UI strings: English keys, translated through the editor's i18n
		// (plugin language files in langs/, e.g. nl.js). Unknown keys fall
		// back to the key itself, so English is the built-in default.
		function tr(key) {
			return (typeof hugerte.translate === 'function') ? hugerte.translate(key) : key;
		}


		// ------------------------------------------------------------------
		// API (same-origin proxy)
		// ------------------------------------------------------------------
		function api(path, opts) {
			return fetch(API + path, opts || { credentials: 'same-origin' }).then(function (r) {
				return r.json().then(function (data) {
					if (!r.ok || !data || !data.ok) {
						throw new Error((data && data.error) ? data.error : ('HTTP ' + r.status));
					}
					return data;
				});
			});
		}


		// ------------------------------------------------------------------
		// day/night - <html data-bs-theme> wins when present (etabler admin
		// theme); otherwise fall back to the config-time __hugerte_dark.
		// ------------------------------------------------------------------
		function applyTheme() {
			if (!panel) return;
			var attr = document.documentElement.getAttribute('data-bs-theme');
			var dark = (attr !== null) ? (attr === 'dark') : (window.__hugerte_dark === true);
			panel.classList.toggle('hugerte-ai--dark', dark);
		}

		function injectStyles() {
			if (document.getElementById(STYLE_ID)) return;
			var s = document.createElement('style');
			s.id = STYLE_ID;
			s.textContent = CSS;
			document.head.appendChild(s);
		}


		// ------------------------------------------------------------------
		// panel DOM (all model/user text goes in via textContent - XSS safe)
		// ------------------------------------------------------------------
		function buildPanel() {
			// Dock inside the editing area, right below the toolbar buttons:
			// anchor to .tox-sidebar-wrap (the iframe wrapper) so the panel
			// starts beneath the toolbar and follows the editor's autoresize.
			// Falls back to the editor container on unusual builds. Works the
			// same on every editor instance (news, pages, tests, front end).
			var c = editor.editorContainer.querySelector('.tox-sidebar-wrap')
			     || editor.editorContainer.querySelector('.tox-editor-container')
			     || editor.editorContainer;
			if (window.getComputedStyle(c).position === 'static') {
				c.style.position = 'relative';
			}

			panel = document.createElement('div');
			panel.className = 'hugerte-ai';
			panel.setAttribute('role', 'complementary');
			panel.setAttribute('aria-label', tr('AI assistant'));

			// header: title + status + close
			var head = document.createElement('div');
			head.className = 'hugerte-ai__head';
			var title = document.createElement('span');
			title.className = 'hugerte-ai__title';
			title.textContent = 'AI';
			elDot = document.createElement('i');
			elDot.className = 'hugerte-ai__dot';
			elStatus = document.createElement('span');
			elStatus.className = 'hugerte-ai__status';
			elStatus.textContent = tr('Connecting...');
			var closeBtn = document.createElement('button');
			closeBtn.className = 'hugerte-ai__close';
			closeBtn.type = 'button';
			closeBtn.setAttribute('aria-label', tr('Close'));
			closeBtn.textContent = '\u00d7';
			closeBtn.addEventListener('click', function () { toggle(false); });
			head.appendChild(title);
			head.appendChild(elDot);
			head.appendChild(elStatus);
			head.appendChild(closeBtn);

			// model select
			var modelsRow = document.createElement('div');
			modelsRow.className = 'hugerte-ai__models';
			elSelect = document.createElement('select');
			elSelect.className = 'hugerte-ai__select';
			elSelect.addEventListener('change', function () { currentModel = elSelect.value; });
			modelsRow.appendChild(elSelect);

			// offline hint
			elOffline = document.createElement('div');
			elOffline.className = 'hugerte-ai__offline';
			var offTxt = document.createElement('span');
			offTxt.textContent = tr('AI server unreachable. Start Ollama or LM Studio and try again.');
			var retryBtn = document.createElement('button');
			retryBtn.type = 'button';
			retryBtn.className = 'hugerte-ai__retry';
			retryBtn.textContent = tr('Retry');
			retryBtn.addEventListener('click', loadModels);
			elOffline.appendChild(offTxt);
			elOffline.appendChild(retryBtn);

			// chat area
			elChat = document.createElement('div');
			elChat.className = 'hugerte-ai__chat';

			// prompt input
			var inputRow = document.createElement('div');
			inputRow.className = 'hugerte-ai__input';
			elInput = document.createElement('textarea');
			elInput.className = 'hugerte-ai__text';
			elInput.rows = 3;
			elInput.placeholder = tr('Ask the AI something... (Enter = send, Shift+Enter = new line)');
			elInput.addEventListener('keydown', function (ev) {
				if (ev.key === 'Enter' && !ev.shiftKey) {
					ev.preventDefault();
					send();
				}
			});
			inputRow.appendChild(elInput);

			var btnsRow = document.createElement('div');
			btnsRow.className = 'hugerte-ai__btns';
			elSel = document.createElement('button');
			elSel.type = 'button';
			elSel.title = tr('Use the selected text as a question');
			elSel.textContent = tr('Selection');
			elSel.addEventListener('click', useSelection);
			elSend = document.createElement('button');
			elSend.type = 'button';
			elSend.textContent = tr('Send');
			elSend.addEventListener('click', send);
			btnsRow.appendChild(elSel);
			btnsRow.appendChild(elSend);
			inputRow.appendChild(btnsRow);

			panel.appendChild(head);
			panel.appendChild(modelsRow);
			panel.appendChild(elOffline);
			panel.appendChild(elChat);
			panel.appendChild(inputRow);
			c.appendChild(panel);

			applyTheme();
		}


		function setStatus(kind, txt) {
			elDot.className = 'hugerte-ai__dot hugerte-ai__dot--' + kind;
			elStatus.textContent = txt;
		}


		// ------------------------------------------------------------------
		// models
		// ------------------------------------------------------------------
		function loadModels() {
			if (modelsLoading) return;
			modelsLoading = true;
			setStatus('wait', tr('Loading models...'));
			elSelect.innerHTML = '';

			api('?mode=models').then(function (data) {
				var models = (data && data.models) ? data.models : [];
				var i, o;
				for (i = 0; i < models.length; i++) {
					o = document.createElement('option');
					o.value = models[i];
					o.textContent = models[i];
					elSelect.appendChild(o);
				}
				// Admin-preferred model when present, else the first one.
				if (PREF && elSelect.querySelector('option[value="' + PREF.replace(/"/g, '\\"') + '"]')) {
					elSelect.value = PREF;
				}
				currentModel = elSelect.value;
				setStatus('ok', models.length ? tr('Ready') : tr('No models installed'));
				elOffline.style.display = 'none';
			}).catch(function (err) {
				setStatus('err', tr('Unreachable'));
				elOffline.style.display = 'block';
				console.error('hugerte ai: models -', err);
			}).then(function () {
				modelsLoading = false;
			});
		}


		// ------------------------------------------------------------------
		// chat
		// ------------------------------------------------------------------
		function addBubble(role, text) {
			var b = document.createElement('div');
			b.className = 'hugerte-ai__bubble hugerte-ai__bubble--' + role;
			var t = document.createElement('div');
			t.className = 'hugerte-ai__txt';
			if (text) {
				t.textContent = text;
			}
			b.appendChild(t);
			elChat.appendChild(b);
			elChat.scrollTop = elChat.scrollHeight;
			return b;
		}

		function finishBubble(bubble, content) {
			bubble.innerHTML = '';
			var t = document.createElement('div');
			t.className = 'hugerte-ai__txt';
			t.textContent = content;
			var actions = document.createElement('div');
			actions.className = 'hugerte-ai__actions';
			var ins = document.createElement('button');
			ins.type = 'button';
			ins.textContent = tr('Insert into text');
			ins.addEventListener('click', function () { insertIntoEditor(content); });
			var copy = document.createElement('button');
			copy.type = 'button';
			copy.textContent = tr('Copy');
			copy.addEventListener('click', function () {
				if (navigator.clipboard) {
					navigator.clipboard.writeText(content).catch(function () { /* ignore */ });
				}
			});
			actions.appendChild(ins);
			actions.appendChild(copy);
			bubble.appendChild(t);
			bubble.appendChild(actions);
			elChat.scrollTop = elChat.scrollHeight;
		}

		function send() {
			if (busy || modelsLoading) return;
			var text = elInput.value.replace(/\s+$/g, '');
			if (text === '') return;
			if (currentModel === '') {
				setStatus('err', 'Kies eerst een model');
				return;
			}

			history.push({ role: 'user', content: text });
			addBubble('user', text);
			elInput.value = '';

			var bubble = addBubble('ai', '');
			var t = bubble.querySelector('.tox .hugerte-ai__txt');
			t.textContent = tr('Thinking...');
			t.classList.add('hugerte-ai__thinking');
			busy = true;
			elSend.disabled = true;
			elSend.textContent = '...';

			api('?mode=chat', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ model: currentModel, messages: history })
			}).then(function (data) {
				history.push({ role: 'assistant', content: data.content });
				finishBubble(bubble, data.content);
			}).catch(function (err) {
				// Drop the failed turn and restore the prompt so it can be
				// re-sent once the server is back.
				history.pop();
				elInput.value = text;
				t.textContent = tr('Error: ') + err.message;
				t.classList.remove('hugerte-ai__thinking');
				t.classList.add('hugerte-ai__error');
			}).then(function () {
				busy = false;
				elSend.disabled = false;
				elSend.textContent = tr('Send');
				elInput.focus({ preventScroll: true });
			});
		}


		// ------------------------------------------------------------------
		// "use selection": put the editor selection into the prompt so the
		// user can turn it into an instruction (rewrite, translate, ...).
		// ------------------------------------------------------------------
		function useSelection() {
			var sel = '';
			try {
				sel = editor.selection ? editor.selection.getContent({ format: 'text' }) : '';
			} catch (e) { /* ignore */ }
			sel = (sel || '').replace(/\n{3,}/g, '\n\n').trim();

			if (sel === '') {
				setStatus('err', tr('No selection in the text'));
				elInput.focus({ preventScroll: true });
				return;
			}

			elInput.value = (elInput.value === '' ? '' : (elInput.value + '\n\n')) + sel;
			elInput.focus({ preventScroll: true });
		}


		// ------------------------------------------------------------------
		// insert a model answer at the cursor. The answer is plain text
		// (sometimes markdown-ish) - escape it, then map blank-line
		// separated blocks to <p> (e107 cleanHtml() safe).
		// ------------------------------------------------------------------
		function insertIntoEditor(content) {
			var html = String(content)
				.replace(/&/g, '&amp;')
				.replace(/</g, '&lt;')
				.replace(/>/g, '&gt;')
				.split(/\n{2,}/)
				.map(function (p) {
					return '<p>' + p.replace(/\n/g, '<br />') + '</p>';
				})
				.join('');
			editor.focus();
			editor.insertContent(html);
		}


		// Height policy: the panel is docked inside the editing area (below
		// the toolbar, above the status bar), so it is exactly as tall as the
		// editor content area - it grows and shrinks with autoresize. The
		// chat scrolls inside the panel; the prompt stays at the bottom.
		function toggle(force) {
			isOpen = (typeof force === 'boolean') ? force : !isOpen;
			panel.classList.toggle('hugerte-ai--open', isOpen);
			if (isOpen) {
				elInput.focus({ preventScroll: true });
			}
		}


		// ------------------------------------------------------------------
		// toolbar button + icon
		//
		// NOTE: this HugeRTE build predates TinyMCE's addToolbarButton() -
		// use addButton() (same shape), like the e107 external plugin does.
		// ------------------------------------------------------------------
		editor.ui.registry.addIcon('hugerte-ai',
			'<svg viewBox="0 0 24 24" width="24" height="24"><path fill="currentColor" d="M12 2 L13.9 8.1 L20 10 L13.9 11.9 L12 18 L10.1 11.9 L4 10 L10.1 8.1 Z M19 14 L19.9 17.1 L23 18 L19.9 18.9 L19 22 L18.1 18.9 L15 18 L18.1 17.1 Z M5 15 L5.7 17.3 L8 18 L5.7 18.7 L5 21 L4.3 18.7 L2 18 L4.3 17.3 Z"/></svg>');

		editor.ui.registry.addButton('hugerte-ai', {
			icon: 'hugerte-ai',
			tooltip: 'AI',
			onAction: function () { toggle(); }
		});


		// ------------------------------------------------------------------
		// lifecycle
		// ------------------------------------------------------------------
		editor.on('init', function () {
			injectStyles();
			buildPanel();
			loadModels();
			if (typeof MutationObserver !== 'undefined') {
				themeWatcher = new MutationObserver(applyTheme);
				themeWatcher.observe(document.documentElement, { attributes: true, attributeFilter: ['data-bs-theme'] });
			}
		});

		editor.on('remove', function () {
			if (themeWatcher) {
				themeWatcher.disconnect();
				themeWatcher = null;
			}
			if (panel && panel.parentNode) {
				panel.parentNode.removeChild(panel);
			}
		});
	});
})();
