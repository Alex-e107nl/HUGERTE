/**
 * e107 external plugin for HugeRTE - download file picker.
 *
 * Registers a download toolbar button (id: hugerte-download). Clicking it
 * opens a small dialog listing the download categories and files of the
 * e107 download plugin that the CURRENT visitor may download. Clicking a
 * file inserts a link to the official download request URL
 * (/download/get/<cat>/<sef>) into the editor:
 *
 *     <a href="/download/get/2/example">Example file</a>
 *
 * The list is served by the same-origin endpoint plugins/download/files.php
 * (class-filtered server-side). The inserted link runs through the download
 * plugin's own access checks at click time, so nothing can be bypassed.
 *
 * The picker is enabled per template: add 'download' to the template's
 * <external_plugins> and 'hugerte-download' to its <toolbar>
 * (see templates/*.xml).
 */
(function () {

	'use strict';

	if (typeof hugerte === 'undefined' || !hugerte.PluginManager) {
		return;
	}

	// Endpoint URL, emitted by wysiwyg_class.php (same pattern as the AI
	// plugin's window.__hugerte_ai). Without it the button is not registered.
	if (typeof window.__hugerte_download === 'undefined' || !window.__hugerte_download.api) {
		return;
	}

	var API   = window.__hugerte_download.api;
	var STYLE_ID = 'hugerte-dl-style';

	hugerte.PluginManager.add('download', function (editor) {

		var overlay = null;   // full-editor overlay
		var dialog  = null;   // the dialog box
		var elList  = null;   // scrollable file list
		var elStatus = null;  // status line (loading / error / empty)
		var isOpen   = false;
		var loaded   = false;
		var themeWatcher = null;


		// ------------------------------------------------------------------
		// helpers
		// ------------------------------------------------------------------
		function tr(key) {
			return (typeof hugerte.translate === 'function') ? hugerte.translate(key) : key;
		}

		function esc(s) {
			return String(s)
				.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
				.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
		}

		// bytes -> "1.2 MB" (download_filesize is stored as a byte count)
		function fmtSize(bytes) {
			var n = parseInt(bytes, 10);
			if (!n || n < 0) { return ''; }
			var units = ['B', 'KB', 'MB', 'GB'];
			var i = 0;
			while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
			return (i === 0 ? n : n.toFixed(1)) + ' ' + units[i];
		}


		// ------------------------------------------------------------------
		// styles - every selector is scoped under .tox: the oxide skin reset
		// (.tox :not(svg):not(rect)) outranks bare class selectors, so all
		// rules need at least that specificity. Day/night follows the admin
		// theme switch (<html data-bs-theme>), like the AI sidebar.
		// ------------------------------------------------------------------
		var CSS = [
			'.tox .hugerte-dl-wrap{position:absolute;top:0;right:0;bottom:0;left:0;z-index:40;',
				'display:none;align-items:center;justify-content:center;background:rgba(0,0,0,.35);}',
			'.tox .hugerte-dl-wrap--open{display:flex;}',
			'.tox .hugerte-dl{display:flex;flex-direction:column;box-sizing:border-box;width:460px;max-width:92%;max-height:80%;',
				'background:#fff;color:#222;border:1px solid #ccc;border-radius:8px;',
				'box-shadow:0 8px 30px rgba(0,0,0,.3);overflow:hidden;font-size:13px;}',
			'.tox .hugerte-dl__head{display:flex;align-items:center;justify-content:space-between;',
				'padding:10px 12px;border-bottom:1px solid #ddd;font-weight:bold;}',
			'.tox .hugerte-dl__head button{background:#f2f2f2;color:#222;border:1px solid #bbb;border-radius:6px;',
				'cursor:pointer;font-size:14px;line-height:1;padding:3px 9px;}',
			'.tox .hugerte-dl__status{padding:8px 12px;color:#666;}',
			'.tox .hugerte-dl__retry{margin-left:8px;background:#f2f2f2;color:#222;border:1px solid #bbb;',
				'border-radius:6px;cursor:pointer;padding:2px 10px;}',
			'.tox .hugerte-dl__list{flex:1;min-height:0;overflow-y:auto;padding:6px 12px 12px;}',
			'.tox .hugerte-dl__cat{margin:10px 0 4px;font-weight:bold;color:#444;}',
			'.tox .hugerte-dl__cat--sub{margin-left:14px;font-weight:normal;color:#666;}',
			'.tox .hugerte-dl__file{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;',
				'margin:2px 0;padding:6px 10px;background:#f7f7f7;color:#222;border:1px solid #ddd;border-radius:6px;',
				'cursor:pointer;text-align:left;font-size:13px;}',
			'.tox .hugerte-dl__file:hover{background:#e9f0fb;border-color:#9bb8e8;}',
			'.tox .hugerte-dl__name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
			'.tox .hugerte-dl__size{color:#888;font-size:11px;white-space:nowrap;}',
			/* night mode */
			'.tox .hugerte-dl--dark .hugerte-dl{background:#1e2126;color:#ddd;border-color:#3a3f47;}',
			'.tox .hugerte-dl--dark .hugerte-dl__head{border-bottom-color:#3a3f47;}',
			'.tox .hugerte-dl--dark .hugerte-dl__head button,.tox .hugerte-dl--dark .hugerte-dl__retry{background:#2a2e34;color:#ddd;border-color:#3a3f47;}',
			'.tox .hugerte-dl--dark .hugerte-dl__status{color:#aaa;}',
			'.tox .hugerte-dl--dark .hugerte-dl__cat{color:#ccc;}',
			'.tox .hugerte-dl--dark .hugerte-dl__cat--sub{color:#aaa;}',
			'.tox .hugerte-dl--dark .hugerte-dl__file{background:#2a2e34;color:#ddd;border-color:#3a3f47;}',
			'.tox .hugerte-dl--dark .hugerte-dl__file:hover{background:#333a45;border-color:#5a6f95;}',
			'.tox .hugerte-dl--dark .hugerte-dl__size{color:#999;}'
		].join('');

		function injectStyles() {
			if (document.getElementById(STYLE_ID)) { return; }
			var el = document.createElement('style');
			el.id = STYLE_ID;
			el.textContent = CSS;
			document.head.appendChild(el);
		}

		function applyTheme() {
			if (!overlay) { return; }
			var dark = document.documentElement.getAttribute('data-bs-theme') === 'dark';
			overlay.classList.toggle('hugerte-dl--dark', dark);
		}


		// ------------------------------------------------------------------
		// dialog
		// ------------------------------------------------------------------
		function setStatus(html) {
			elList.style.display = 'none';
			elStatus.style.display = '';
			elStatus.innerHTML = html;
			var btn = elStatus.querySelector('.hugerte-dl__retry');
			if (btn) {
				btn.addEventListener('click', function () { load(); });
			}
		}

		function buildDialog() {
			var c = editor.editorContainer || editor.getContainer();

			overlay = document.createElement('div');
			overlay.className = 'hugerte-dl-wrap';

			dialog = document.createElement('div');
			dialog.className = 'hugerte-dl';
			dialog.setAttribute('role', 'dialog');
			dialog.setAttribute('aria-label', tr('Insert download link'));

			var head = document.createElement('div');
			head.className = 'hugerte-dl__head';
			var title = document.createElement('span');
			title.textContent = tr('Insert download link');
			var closeBtn = document.createElement('button');
			closeBtn.type = 'button';
			closeBtn.setAttribute('aria-label', tr('Close'));
			closeBtn.textContent = '\u00D7';
			closeBtn.addEventListener('click', function () { toggle(false); });
			head.appendChild(title);
			head.appendChild(closeBtn);

			elStatus = document.createElement('div');
			elStatus.className = 'hugerte-dl__status';

			elList = document.createElement('div');
			elList.className = 'hugerte-dl__list';

			dialog.appendChild(head);
			dialog.appendChild(elStatus);
			dialog.appendChild(elList);
			overlay.appendChild(dialog);
			c.appendChild(overlay);

			// close on overlay click (not on dialog clicks)
			overlay.addEventListener('click', function (ev) {
				if (ev.target === overlay) { toggle(false); }
			});
			// close on Escape while open
			document.addEventListener('keydown', function (ev) {
				if (isOpen && ev.key === 'Escape') { toggle(false); }
			});

			applyTheme();
			if (typeof MutationObserver !== 'undefined') {
				themeWatcher = new MutationObserver(applyTheme);
				themeWatcher.observe(document.documentElement, { attributes: true, attributeFilter: ['data-bs-theme'] });
			}
		}


		// ------------------------------------------------------------------
		// data
		// ------------------------------------------------------------------
		function load() {
			setStatus(esc(tr('Loading files...')));

			fetch(API, { credentials: 'same-origin' }).then(function (r) {
				return r.json();
			}).then(function (data) {
				if (!data || !data.ok) {
					throw new Error((data && data.error) || 'error');
				}
				render(data);
			}).catch(function () {
				setStatus(esc(tr('Download list unavailable')) +
					'<button type="button" class="hugerte-dl__retry">' + esc(tr('Retry')) + '</button>');
			});
		}

		function render(data) {
			elStatus.style.display = 'none';
			elList.style.display = '';
			elList.innerHTML = '';

			var cats = data.categories || [];
			var files = data.files || [];
			var byCat = {};
			files.forEach(function (f) {
				(f.cat in byCat) ? byCat[f.cat].push(f) : (byCat[f.cat] = [f]);
			});

			// category depth for indenting sub-categories (parent chain)
			var catById = {};
			cats.forEach(function (c) { catById[c.id] = c; });
			function depth(cat) {
				var d = 0, p = cat.parent;
				while (p && catById[p] && d < 10) { d++; p = catById[p].parent; }
				return d;
			}

			var shown = 0;
			cats.forEach(function (cat) {
				var list = byCat[cat.id];
				if (!list || !list.length) { return; }
				shown += list.length;

				var h = document.createElement('div');
				h.className = 'hugerte-dl__cat' + (depth(cat) ? ' hugerte-dl__cat--sub' : '');
				if (depth(cat)) { h.style.marginLeft = (14 * depth(cat)) + 'px'; }
				h.textContent = cat.name;
				elList.appendChild(h);

				list.forEach(function (f) {
					var row = document.createElement('button');
					row.type = 'button';
					row.className = 'hugerte-dl__file';

					var name = document.createElement('span');
					name.className = 'hugerte-dl__name';
					name.textContent = f.name;

					row.appendChild(name);

					var size = fmtSize(f.size);
					if (size) {
						var s = document.createElement('span');
						s.className = 'hugerte-dl__size';
						s.textContent = size;
						row.appendChild(s);
					}

					row.addEventListener('click', function () {
						insert(f);
					});
					elList.appendChild(row);
				});
			});

			if (!shown) {
				setStatus(esc(tr('No download files available')));
			}
		}

		function insert(f) {
			// Plain anchor labelled with the file name: e107 cleanHtml()
			// keeps <a href> on save, and a clean text label looks best in
			// the published content.
			var html = '<a href="' + esc(f.url) + '">' + esc(f.name) + '</a>';
			editor.insertContent(html);
			toggle(false);
		}


		// ------------------------------------------------------------------
		// open / close
		// ------------------------------------------------------------------
		function toggle(force) {
			isOpen = (typeof force === 'boolean') ? force : !isOpen;
			if (!overlay) { return; }
			overlay.classList.toggle('hugerte-dl-wrap--open', isOpen);
			if (isOpen) {
				if (!loaded) {
					loaded = true;
					load();
				}
				var btn = overlay.querySelector('.hugerte-dl__head button');
				if (btn) { btn.focus({ preventScroll: true }); }
			}
		}


		// ------------------------------------------------------------------
		// toolbar button + icon (download arrow over a line)
		//
		// Solid fill with currentColor, like the built-in oxide icons, so it
		// follows the toolbar colour in day and night mode.
		// ------------------------------------------------------------------
		editor.ui.registry.addIcon('hugerte-download',
			'<svg viewBox="0 0 24 24" width="24" height="24"><path fill="currentColor" d="M11 3h2v8h3.5L12 15.5 7.5 11H11V3zM5 18h14v2H5v-2z"/></svg>');

		editor.ui.registry.addButton('hugerte-download', {
			icon: 'hugerte-download',
			tooltip: tr('Downloads'),
			onAction: function () { toggle(); }
		});


		// ------------------------------------------------------------------
		// lifecycle
		// ------------------------------------------------------------------
		editor.on('init', function () {
			injectStyles();
			buildDialog();
		});

		editor.on('remove', function () {
			if (themeWatcher) {
				themeWatcher.disconnect();
				themeWatcher = null;
			}
			if (overlay && overlay.parentNode) {
				overlay.parentNode.removeChild(overlay);
			}
		});
	});
})();