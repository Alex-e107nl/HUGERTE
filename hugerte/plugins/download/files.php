<?php
/*
 * e107 website system
 *
 * Copyright (C) e107 Inc (e107.org)
 * Released under the terms and conditions of the
 * GNU General Public License (http://www.gnu.org/licenses/gpl.txt)
 */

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
 * Download file picker backend for the HugeRTE editor.
 *
 * The editor's download button (plugins/download/plugin.js) fetches THIS
 * endpoint (same origin, like the AI proxy) and lists the download
 * categories and files the CURRENT visitor may download, so they can be
 * inserted into the editor as links.
 *
 * Response: {"ok":true,"categories":[{"id","name","parent"}],
 *            "files":[{"id","name","cat","size","url"}]}
 *
 * Security notes:
 *  - Only reachable by users who may post HTML (wysiwyg::isAllowed()).
 *  - Categories are filtered by download_category_class, files by
 *    download_class + download_visible - the same check_class() calls the
 *    download plugin itself uses - so the list never leaks files the
 *    current user could not download anyway.
 *  - The inserted link points at the official /download/get/<cat>/<sef>
 *    request URL: every class check, limit and the download counter run
 *    again at CLICK time in the download plugin (request.php), so links
 *    placed in content can never bypass access control.
 */
class e107HugerteDownloadFiles
{
	function __construct()
	{
		header('Content-Type: application/json; charset=utf-8');
		header('Cache-Control: no-store');

		if(!e107::isInstalled('download'))
		{
			$this->fail('Download plugin not active', 404);
		}

		$categories = $this->getCategories();
		$files      = $this->getFiles($categories);

		echo json_encode(array('ok' => true, 'categories' => $categories, 'files' => $files));
	}


	/**
	 * JSON error response + exit.
	 *
	 * @param string $msg  human readable error (shown in the dialog)
	 * @param int    $code HTTP status
	 * @return never
	 */
	protected function fail($msg, $code = 500)
	{
		if(!headers_sent())
		{
			http_response_code($code);
		}
		echo json_encode(array('ok' => false, 'error' => $msg));
		exit;
	}


	/**
	 * All categories the current visitor may see, in the download plugin's
	 * own order (download_category_order, then name).
	 *
	 * @return array list of array('id','name','parent')
	 */
	protected function getCategories()
	{
		// Long-stable DB API (db_Select_gen + db_Fetch): works on every
		// e107 2.x version. createQueryBuilder() is NOT safe to use here -
		// it proved incompatible with some 2.3.x release combinations.
		$db  = e107::getDb();
		$sql = 'SELECT * FROM #download_category';
		$sql .= ' ORDER BY download_category_order, download_category_name';

		$cats = array();
		if($db->db_Select_gen($sql))
		{
			while($row = $db->db_Fetch())
			{
				// Same check as download::loadCategories().
				if(check_class(varset($row['download_category_class'], 0)))
				{
					$cats[] = array(
						'id'     => (int) $row['download_category_id'],
						'name'   => (string) $row['download_category_name'],
						'parent' => (int) $row['download_category_parent'],
					);
				}
			}
		}
		return $cats;
	}


	/**
	 * All active files in the given (already class-filtered) categories that
	 * the current visitor may download.
	 *
	 * @param array $cats result of getCategories()
	 * @return array list of array('id','name','cat','size','url')
	 */
	protected function getFiles($cats)
	{
		if(empty($cats))
		{
			return array();
		}

		$allowed = array();
		foreach($cats as $c)
		{
			$allowed[$c['id']] = true;
		}

		$db  = e107::getDb();
		$sql = 'SELECT * FROM #download';
		$sql .= ' WHERE download_active > 0';
		$sql .= ' ORDER BY download_name';

		$files = array();
		if($db->db_Select_gen($sql))
		{
			while($row = $db->db_Fetch())
			{
				$catId = (int) $row['download_category'];

				if(!isset($allowed[$catId]))
				{
					continue;	// category not visible to this visitor
				}
				if(!check_class(varset($row['download_class'], 0)))
				{
					continue;
				}
				if(!check_class(varset($row['download_visible'], 0)))
				{
					continue;
				}

				$files[] = array(
					'id'   => (int) $row['download_id'],
					'name' => (string) $row['download_name'],
					'cat'  => $catId,
					'size' => (string) $row['download_filesize'],
					'url'  => $this->relativeUrl(e107::url('download', 'get', $row)),
				);
			}
		}
		return $files;
	}


	/**
	 * Strip scheme + host from an absolute e107 URL, so the inserted link is
	 * root-relative ("/download/get/2/...") and keeps working on any domain.
	 *
	 * @param string $url
	 * @return string
	 */
	protected function relativeUrl($url)
	{
		$parts = parse_url($url);
		if(!is_array($parts) || empty($parts['path']))
		{
			return $url;
		}
		$path = $parts['path'];
		if(!empty($parts['query']))
		{
			$path .= '?' . $parts['query'];
		}
		return $path;
	}
}

new e107HugerteDownloadFiles();