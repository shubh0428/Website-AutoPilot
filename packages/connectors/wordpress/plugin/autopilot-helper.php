<?php
/**
 * Plugin Name: Autopilot Core Helper
 * Description: Lets Autopilot Core draft changes to live pages, set SEO fields and JSON-LD, manage 301 redirects and keep a change log, all through the REST API under autopilot/v1. It never reads or exposes users or comments.
 * Version: 1.0.0
 * Requires at least: 6.0
 * Requires PHP: 7.4
 * License: GPL-2.0-or-later
 *
 * Routes (every one needs the edit_pages capability, item routes also need edit_post on that item):
 *   GET    autopilot/v1/status                 plugin version and whether the caller can edit pages
 *   GET    autopilot/v1/seo/<id>               { post_id, title, description, schema }
 *   POST   autopilot/v1/seo/<id>               set any of title, description, schema (null removes schema)
 *   POST   autopilot/v1/preview/<id>           { post_id, preview_url } shareable preview of a draft item
 *   POST   autopilot/v1/drafts                 { post_id, title?, content?, seo? } pending change, live untouched
 *   GET    autopilot/v1/drafts/<id>            the pending change
 *   DELETE autopilot/v1/drafts/<id>            discard it
 *   POST   autopilot/v1/drafts/<id>/apply      write it to the post (WordPress saves a revision) and its meta
 *   GET    autopilot/v1/redirects              all redirects
 *   POST   autopilot/v1/redirects              { from, to, active? } new 301 redirect, inactive by default
 *   POST   autopilot/v1/redirects/<id>         { active } turn a redirect on or off
 *   DELETE autopilot/v1/redirects/<id>         remove a redirect
 *   GET    autopilot/v1/log                    the last 200 change log entries
 *
 * Front end: SEO title, meta description and JSON-LD come from post meta and are printed in wp_head for
 * everyone (bots and people see the same page). Active redirects answer 301 on template_redirect. A valid
 * autopilot_preview token shows a draft or a pending change to whoever holds the link, marked noindex.
 */

if (!defined('ABSPATH')) {
	exit;
}

const AUTOPILOT_HELPER_VERSION = '1.0.0';
const AUTOPILOT_META_TITLE = '_autopilot_seo_title';
const AUTOPILOT_META_DESCRIPTION = '_autopilot_seo_description';
const AUTOPILOT_META_SCHEMA = '_autopilot_schema';
const AUTOPILOT_OPTION_DRAFTS = 'autopilot_drafts';
const AUTOPILOT_OPTION_PREVIEWS = 'autopilot_previews';
const AUTOPILOT_PREVIEW_TTL = 2 * DAY_IN_SECONDS;

/** Tables: redirects and change log. Created on activation. */
function autopilot_tables() {
	global $wpdb;
	return array(
		'redirects' => $wpdb->prefix . 'autopilot_redirects',
		'log'       => $wpdb->prefix . 'autopilot_log',
	);
}

register_activation_hook(__FILE__, function () {
	global $wpdb;
	require_once ABSPATH . 'wp-admin/includes/upgrade.php';
	$t       = autopilot_tables();
	$charset = $wpdb->get_charset_collate();
	dbDelta("CREATE TABLE {$t['redirects']} (
		id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
		source varchar(2048) NOT NULL,
		target varchar(2048) NOT NULL,
		active tinyint(1) NOT NULL DEFAULT 0,
		created_at datetime NOT NULL,
		PRIMARY KEY  (id),
		KEY source (source(191))
	) $charset;");
	dbDelta("CREATE TABLE {$t['log']} (
		id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
		action varchar(64) NOT NULL,
		object_id bigint(20) unsigned NOT NULL DEFAULT 0,
		detail longtext NULL,
		created_at datetime NOT NULL,
		PRIMARY KEY  (id)
	) $charset;");
	add_option(AUTOPILOT_OPTION_DRAFTS, array(), '', false);
	add_option(AUTOPILOT_OPTION_PREVIEWS, array(), '', false);
});

/** Appends one change log entry. Detail never holds personal data, only field names and ids. */
function autopilot_log($action, $object_id, $detail = array()) {
	global $wpdb;
	$wpdb->insert(autopilot_tables()['log'], array(
		'action'     => $action,
		'object_id'  => (int) $object_id,
		'detail'     => wp_json_encode($detail),
		'created_at' => current_time('mysql', true),
	));
}

function autopilot_seo_state($post_id) {
	$schema = get_post_meta($post_id, AUTOPILOT_META_SCHEMA, true);
	return array(
		'post_id'     => (int) $post_id,
		'title'       => (string) get_post_meta($post_id, AUTOPILOT_META_TITLE, true),
		'description' => (string) get_post_meta($post_id, AUTOPILOT_META_DESCRIPTION, true),
		'schema'      => $schema ? json_decode($schema, true) : null,
	);
}

/** Writes the SEO fields present in $seo; an empty string or null clears a field. */
function autopilot_write_seo($post_id, $seo) {
	if (array_key_exists('title', $seo)) {
		update_post_meta($post_id, AUTOPILOT_META_TITLE, sanitize_text_field((string) $seo['title']));
	}
	if (array_key_exists('description', $seo)) {
		update_post_meta($post_id, AUTOPILOT_META_DESCRIPTION, sanitize_textarea_field((string) $seo['description']));
	}
	if (array_key_exists('schema', $seo)) {
		if (null === $seo['schema']) {
			delete_post_meta($post_id, AUTOPILOT_META_SCHEMA);
		} else {
			update_post_meta($post_id, AUTOPILOT_META_SCHEMA, wp_slash(wp_json_encode($seo['schema'])));
		}
	}
}

function autopilot_issue_preview($post_id, $draft_id = null) {
	$previews = get_option(AUTOPILOT_OPTION_PREVIEWS, array());
	$now      = time();
	foreach ($previews as $token => $p) {
		if ($p['expires'] < $now) {
			unset($previews[$token]);
		}
	}
	$token            = wp_generate_password(32, false, false);
	$previews[$token] = array('post_id' => (int) $post_id, 'draft_id' => $draft_id, 'expires' => $now + AUTOPILOT_PREVIEW_TTL);
	update_option(AUTOPILOT_OPTION_PREVIEWS, $previews, false);
	$post = get_post($post_id);
	$url  = 'publish' === $post->post_status ? get_permalink($post) : get_preview_post_link($post);
	return add_query_arg('autopilot_preview', $token, $url);
}

/** The preview grant for the current request, or null. */
function autopilot_preview_grant() {
	if (empty($_GET['autopilot_preview'])) {
		return null;
	}
	$token    = sanitize_key(wp_unslash($_GET['autopilot_preview']));
	$previews = get_option(AUTOPILOT_OPTION_PREVIEWS, array());
	$grant    = isset($previews[$token]) ? $previews[$token] : null;
	return ($grant && $grant['expires'] >= time()) ? $grant : null;
}

function autopilot_pending_for_request($post_id) {
	$grant = autopilot_preview_grant();
	if (!$grant || (int) $grant['post_id'] !== (int) $post_id || empty($grant['draft_id'])) {
		return null;
	}
	$drafts = get_option(AUTOPILOT_OPTION_DRAFTS, array());
	return isset($drafts[$grant['draft_id']]) ? $drafts[$grant['draft_id']] : null;
}

// ---------------------------------------------------------------------------------------------------
// REST routes
// ---------------------------------------------------------------------------------------------------

function autopilot_can_edit_pages() {
	return current_user_can('edit_pages');
}

function autopilot_can_edit_item(WP_REST_Request $req) {
	$id = (int) ($req['id'] ?? $req['post_id']);
	return current_user_can('edit_pages') && $id > 0 && current_user_can('edit_post', $id);
}

function autopilot_get_draft_or_error($id) {
	$drafts = get_option(AUTOPILOT_OPTION_DRAFTS, array());
	if (!isset($drafts[$id])) {
		return new WP_Error('autopilot_no_draft', 'No pending change has that id.', array('status' => 404));
	}
	return $drafts[$id];
}

function autopilot_redirect_row($row) {
	return array(
		'id'          => (int) $row->id,
		'from'        => $row->source,
		'to'          => $row->target,
		'status_code' => 301,
		'active'      => (bool) $row->active,
	);
}

add_action('rest_api_init', function () {
	$ns = 'autopilot/v1';

	register_rest_route($ns, '/status', array(
		'methods'             => 'GET',
		'permission_callback' => 'autopilot_can_edit_pages',
		'callback'            => function () {
			return array('plugin' => 'autopilot-helper', 'version' => AUTOPILOT_HELPER_VERSION, 'can_edit_pages' => true);
		},
	));

	register_rest_route($ns, '/seo/(?P<id>\d+)', array(
		array(
			'methods'             => 'GET',
			'permission_callback' => 'autopilot_can_edit_item',
			'callback'            => function (WP_REST_Request $req) {
				return autopilot_seo_state((int) $req['id']);
			},
		),
		array(
			'methods'             => 'POST',
			'permission_callback' => 'autopilot_can_edit_item',
			'callback'            => function (WP_REST_Request $req) {
				$id = (int) $req['id'];
				$seo = $req->get_json_params();
				autopilot_write_seo($id, is_array($seo) ? $seo : array());
				autopilot_log('seo_update', $id, array('fields' => array_keys((array) $seo)));
				return autopilot_seo_state($id);
			},
		),
	));

	register_rest_route($ns, '/preview/(?P<id>\d+)', array(
		'methods'             => 'POST',
		'permission_callback' => 'autopilot_can_edit_item',
		'callback'            => function (WP_REST_Request $req) {
			$id = (int) $req['id'];
			return array('post_id' => $id, 'preview_url' => autopilot_issue_preview($id));
		},
	));

	register_rest_route($ns, '/drafts', array(
		'methods'             => 'POST',
		'permission_callback' => 'autopilot_can_edit_item',
		'callback'            => function (WP_REST_Request $req) {
			$post_id = (int) $req['post_id'];
			if (!get_post($post_id)) {
				return new WP_Error('rest_post_invalid_id', 'Invalid post ID.', array('status' => 404));
			}
			$draft = array('id' => wp_generate_uuid4(), 'post_id' => $post_id, 'created' => gmdate('c'));
			foreach (array('title', 'content') as $k) {
				if (is_string($req[$k])) {
					$draft[$k] = $req[$k];
				}
			}
			if (is_array($req['seo'])) {
				$draft['seo'] = $req['seo'];
			}
			$drafts               = get_option(AUTOPILOT_OPTION_DRAFTS, array());
			$drafts[$draft['id']] = $draft;
			update_option(AUTOPILOT_OPTION_DRAFTS, $drafts, false);
			autopilot_log('draft_create', $post_id, array('draft' => $draft['id']));
			$draft['status']      = 'pending';
			$draft['preview_url'] = autopilot_issue_preview($post_id, $draft['id']);
			return new WP_REST_Response($draft, 201);
		},
	));

	$draft_can = function (WP_REST_Request $req) {
		$d = autopilot_get_draft_or_error($req['id']);
		return is_wp_error($d) ? autopilot_can_edit_pages() : (current_user_can('edit_pages') && current_user_can('edit_post', $d['post_id']));
	};

	register_rest_route($ns, '/drafts/(?P<id>[a-f0-9-]+)', array(
		array(
			'methods'             => 'GET',
			'permission_callback' => $draft_can,
			'callback'            => function (WP_REST_Request $req) {
				$d = autopilot_get_draft_or_error($req['id']);
				return is_wp_error($d) ? $d : array_merge($d, array('status' => 'pending'));
			},
		),
		array(
			'methods'             => 'DELETE',
			'permission_callback' => $draft_can,
			'callback'            => function (WP_REST_Request $req) {
				$d = autopilot_get_draft_or_error($req['id']);
				if (is_wp_error($d)) {
					return $d;
				}
				$drafts = get_option(AUTOPILOT_OPTION_DRAFTS, array());
				unset($drafts[$d['id']]);
				update_option(AUTOPILOT_OPTION_DRAFTS, $drafts, false);
				autopilot_log('draft_discard', $d['post_id'], array('draft' => $d['id']));
				return array('deleted' => true, 'id' => $d['id']);
			},
		),
	));

	register_rest_route($ns, '/drafts/(?P<id>[a-f0-9-]+)/apply', array(
		'methods'             => 'POST',
		'permission_callback' => $draft_can,
		'callback'            => function (WP_REST_Request $req) {
			$d = autopilot_get_draft_or_error($req['id']);
			if (is_wp_error($d)) {
				return $d;
			}
			$update = array('ID' => $d['post_id']);
			if (isset($d['title'])) {
				$update['post_title'] = $d['title'];
			}
			if (isset($d['content'])) {
				$update['post_content'] = $d['content'];
			}
			if (count($update) > 1) {
				$result = wp_update_post(wp_slash($update), true); // saves a revision of the post
				if (is_wp_error($result)) {
					return $result;
				}
			}
			if (!empty($d['seo'])) {
				autopilot_write_seo($d['post_id'], $d['seo']);
			}
			$drafts = get_option(AUTOPILOT_OPTION_DRAFTS, array());
			unset($drafts[$d['id']]);
			update_option(AUTOPILOT_OPTION_DRAFTS, $drafts, false);
			autopilot_log('draft_apply', $d['post_id'], array('draft' => $d['id']));
			return array('id' => $d['id'], 'post_id' => $d['post_id'], 'applied' => true, 'link' => get_permalink($d['post_id']));
		},
	));

	register_rest_route($ns, '/redirects', array(
		array(
			'methods'             => 'GET',
			'permission_callback' => 'autopilot_can_edit_pages',
			'callback'            => function () {
				global $wpdb;
				$rows = $wpdb->get_results('SELECT * FROM ' . autopilot_tables()['redirects'] . ' ORDER BY id');
				return array_map('autopilot_redirect_row', $rows);
			},
		),
		array(
			'methods'             => 'POST',
			'permission_callback' => 'autopilot_can_edit_pages',
			'callback'            => function (WP_REST_Request $req) {
				global $wpdb;
				$from = (string) $req['from'];
				$to   = esc_url_raw((string) $req['to']);
				if ('' === $from || '/' !== $from[0] || '' === $to) {
					return new WP_Error('rest_invalid_param', 'Invalid parameter(s): from, to', array('status' => 400));
				}
				$t = autopilot_tables()['redirects'];
				$wpdb->insert($t, array(
					'source'     => $from,
					'target'     => $to,
					'active'     => true === $req['active'] ? 1 : 0,
					'created_at' => current_time('mysql', true),
				));
				$id = (int) $wpdb->insert_id;
				autopilot_log('redirect_create', $id, array('from' => $from, 'to' => $to));
				$row = $wpdb->get_row($wpdb->prepare("SELECT * FROM $t WHERE id = %d", $id));
				return new WP_REST_Response(autopilot_redirect_row($row), 201);
			},
		),
	));

	register_rest_route($ns, '/redirects/(?P<id>\d+)', array(
		array(
			'methods'             => 'POST',
			'permission_callback' => 'autopilot_can_edit_pages',
			'callback'            => function (WP_REST_Request $req) {
				global $wpdb;
				$t   = autopilot_tables()['redirects'];
				$id  = (int) $req['id'];
				$row = $wpdb->get_row($wpdb->prepare("SELECT * FROM $t WHERE id = %d", $id));
				if (!$row) {
					return new WP_Error('autopilot_no_redirect', 'No redirect has that id.', array('status' => 404));
				}
				if (is_bool($req['active'])) {
					$wpdb->update($t, array('active' => $req['active'] ? 1 : 0), array('id' => $id));
				}
				autopilot_log('redirect_update', $id, array('active' => $req['active']));
				return autopilot_redirect_row($wpdb->get_row($wpdb->prepare("SELECT * FROM $t WHERE id = %d", $id)));
			},
		),
		array(
			'methods'             => 'DELETE',
			'permission_callback' => 'autopilot_can_edit_pages',
			'callback'            => function (WP_REST_Request $req) {
				global $wpdb;
				$t   = autopilot_tables()['redirects'];
				$id  = (int) $req['id'];
				$row = $wpdb->get_row($wpdb->prepare("SELECT * FROM $t WHERE id = %d", $id));
				if (!$row) {
					return new WP_Error('autopilot_no_redirect', 'No redirect has that id.', array('status' => 404));
				}
				$wpdb->delete($t, array('id' => $id));
				autopilot_log('redirect_delete', $id, array('from' => $row->source));
				return array('deleted' => true, 'previous' => autopilot_redirect_row($row));
			},
		),
	));

	register_rest_route($ns, '/log', array(
		'methods'             => 'GET',
		'permission_callback' => 'autopilot_can_edit_pages',
		'callback'            => function () {
			global $wpdb;
			$rows = $wpdb->get_results('SELECT id, action, object_id, detail, created_at FROM ' . autopilot_tables()['log'] . ' ORDER BY id DESC LIMIT 200');
			return array_map(function ($r) {
				return array(
					'id'        => (int) $r->id,
					'action'    => $r->action,
					'object_id' => (int) $r->object_id,
					'detail'    => json_decode($r->detail, true),
					'date'      => mysql_to_rfc3339($r->created_at),
				);
			}, $rows);
		},
	));
});

// ---------------------------------------------------------------------------------------------------
// Front end
// ---------------------------------------------------------------------------------------------------

/** Active 301 redirects, matched on the request path with or without a trailing slash. */
add_action('template_redirect', function () {
	global $wpdb;
	$path = wp_parse_url(isset($_SERVER['REQUEST_URI']) ? wp_unslash($_SERVER['REQUEST_URI']) : '/', PHP_URL_PATH);
	if (!$path) {
		return;
	}
	$t      = autopilot_tables()['redirects'];
	$target = $wpdb->get_var($wpdb->prepare(
		"SELECT target FROM $t WHERE active = 1 AND source IN (%s, %s, %s) ORDER BY id DESC LIMIT 1",
		$path,
		trailingslashit($path),
		untrailingslashit($path)
	));
	if ($target) {
		wp_redirect(esc_url_raw($target), 301, 'Autopilot Core');
		exit;
	}
}, 1);

/** Lets a preview token holder see the matching draft, with any pending change layered on top. */
add_filter('posts_results', function ($posts, $query) {
	$grant = autopilot_preview_grant();
	if (!$grant || !$query->is_main_query() || 1 !== count($posts) || (int) $posts[0]->ID !== (int) $grant['post_id']) {
		return $posts;
	}
	$post              = clone $posts[0];
	$post->post_status = 'publish';
	$pending           = autopilot_pending_for_request($post->ID);
	if ($pending) {
		if (isset($pending['title'])) {
			$post->post_title = $pending['title'];
		}
		if (isset($pending['content'])) {
			$post->post_content = $pending['content'];
		}
	}
	nocache_headers();
	return array($post);
}, 10, 2);

/** Previews are never indexed. */
add_filter('wp_robots', function ($robots) {
	if (autopilot_preview_grant()) {
		$robots['noindex'] = true;
	}
	return $robots;
});

function autopilot_current_seo() {
	if (!is_singular()) {
		return null;
	}
	$id      = get_queried_object_id();
	$seo     = autopilot_seo_state($id);
	$pending = autopilot_pending_for_request($id);
	if ($pending && !empty($pending['seo'])) {
		$seo = array_merge($seo, $pending['seo']);
	}
	return $seo;
}

add_filter('pre_get_document_title', function ($title) {
	$seo = autopilot_current_seo();
	return ($seo && '' !== $seo['title']) ? $seo['title'] : $title;
}, 20);

add_action('wp_head', function () {
	$seo = autopilot_current_seo();
	if (!$seo) {
		return;
	}
	if ('' !== $seo['description']) {
		printf("<meta name=\"description\" content=\"%s\" />\n", esc_attr($seo['description']));
	}
	if (!empty($seo['schema'])) {
		// JSON_HEX_TAG keeps a stray </script> inside the data from closing the tag.
		printf("<script type=\"application/ld+json\">%s</script>\n", wp_json_encode($seo['schema'], JSON_UNESCAPED_SLASHES | JSON_HEX_TAG));
	}
}, 1);
