if (typeof ajax_helpers === 'undefined') {
    var ajax_helpers = function () {
        var drag_drop_files = [];
        var window_location = window.location;
        var ajax_busy = false;
        var set_intervals = {}

        function getCookie(name) {
            var cookieValue = null;
            if (document.cookie && document.cookie !== '') {
                var cookies = document.cookie.split(';');
                for (var i = 0; i < cookies.length; i++) {
                    var cookie = cookies[i].trim();
                    if (cookie.substring(0, name.length + 1) === (name + '=')) {
                        cookieValue = decodeURIComponent(cookie.substring(name.length + 1));
                        break;
                    }
                }
            }
            return cookieValue;
        }

        function is_visible(el) {
            return !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
        }

        // querySelectorAll that understands jQuery's :visible / :hidden pseudo
        // selectors (used by e.g. toast_commands), which native CSS does not.
        function query_all(selector) {
            var visibility = null;
            var match = selector.match(/:(visible|hidden)\s*$/);
            if (match) {
                visibility = match[1];
                selector = selector.slice(0, match.index);
            }
            var nodes = Array.prototype.slice.call(document.querySelectorAll(selector));
            if (visibility === 'visible') {
                return nodes.filter(is_visible);
            }
            if (visibility === 'hidden') {
                return nodes.filter(function (el) { return !is_visible(el); });
            }
            return nodes;
        }

        function on_ready(fn) {
            if (document.readyState !== 'loading') {
                fn();
            } else {
                document.addEventListener('DOMContentLoaded', fn);
            }
        }

        // Re-create <script> elements so the browser executes them. innerHTML does
        // not run scripts, but jQuery's .html()/.append()/.replaceWith() did, and
        // command responses (toasts, modals, page-load scripts) rely on it.
        function activate_scripts(node) {
            var scripts = [];
            if (node.tagName === 'SCRIPT') {
                scripts.push(node);
            }
            if (node.querySelectorAll) {
                node.querySelectorAll('script').forEach(function (s) {
                    scripts.push(s);
                });
            }
            scripts.forEach(function (old) {
                var s = document.createElement('script');
                for (var i = 0; i < old.attributes.length; i++) {
                    s.setAttribute(old.attributes[i].name, old.attributes[i].value);
                }
                s.text = old.textContent;
                old.parentNode.replaceChild(s, old);
            });
        }

        function set_html(target, html) {
            target.innerHTML = html;
            activate_scripts(target);
        }

        function ajax_error() {
            document.documentElement.classList.remove('wait');
            ajax_helpers.ajax_busy = false;
        }

        // A request still in flight when the page is left fails with no answer, and that is the user leaving, not
        // something to tell them about. pagehide is the page going: from then on nothing is shown, until the page is
        // shown again (back from the browser's back-forward cache). A browser may stop the page's requests as soon
        // as the leave starts, before pagehide, so a failure in the few seconds after beforeunload is held, and shown
        // only if the page is still here once they are up. beforeunload also comes for a download link, and for a
        // page that asks before it is left and is stayed on: a real failure there is shown late rather than lost.
        var leave_hold_ms = 3000;
        var leaving = null;
        var held = [];
        var hidden = false;
        window.addEventListener('beforeunload', function () {
            if (leaving) {
                clearTimeout(leaving);
            }
            leaving = window.setTimeout(function () {
                leaving = null;
                var failures = held;
                held = [];
                if (!hidden) {
                    failures.forEach(function (failure) {
                        failure();
                    });
                }
            }, leave_hold_ms);
        });
        window.addEventListener('pagehide', function () {
            hidden = true;
            held = [];
        });
        window.addEventListener('pageshow', function () {
            hidden = false;
        });

        // A request failed and its caller passed no error of its own and did not ask to be quiet. The page has been
        // freed; without this nothing else was shown, so a button press or a form post that got an error, ran out of
        // time or lost its connection looked as if it had never been made.
        function failed_unhandled(response, reason, method, url) {
            if (hidden) {
                return;
            }
            var request = {method: String(method).toLowerCase(), url: String(url)};
            function report() {
                if (typeof ajax_helpers.request_failed !== 'function') {
                    return;
                }
                try {
                    ajax_helpers.request_failed(response, reason, request);
                } catch (e) {
                    console.error(e);
                }
            }
            if (leaving) {
                held.push(report);
            } else {
                report();
            }
        }

        // The default for ajax_helpers.request_failed: a notice saying which failure it was. A page can replace it
        // to word the notice its own way, or with a function that does nothing to show none.
        function request_failed(response, reason, request) {
            var status = response ? response.status : 0;
            console.warn('ajax_helpers: ' + request.method.toUpperCase() + ' ' + request.url + ' failed: ' +
                (reason === 'status' ? 'error ' + status : reason));
            show_notice(failure_message(status, reason, request.method));
        }

        // A post that fails once it is sent may have been done all the same: a 5xx (a proxy's 502 or 504 often comes
        // while the server is still saving), a timeout or a dropped connection can come after the server has saved,
        // and 'body' and 'commands' come after it has answered. Those never suggest sending it again. A 4xx is the
        // server refusing it, and sending it again would be refused too. A get can always be tried again. An error
        // status is not named: the number means nothing to the user, and the console line above has it. 413 is the
        // one they can act on.
        function failure_message(status, reason, method) {
            if (reason === 'status' && status === 413) {
                return 'This is too large to send.';
            }
            if (method === 'get') {
                if (reason === 'status') {
                    return 'Something went wrong. Please try again.';
                }
                if (reason === 'timeout') {
                    return 'No answer came in time. Please try again.';
                }
                if (reason === 'body' || reason === 'commands') {
                    return 'The answer could not be shown. Please try again.';
                }
                return 'The server could not be reached. Check your connection and try again.';
            }
            if (reason === 'status' && status >= 400 && status < 500) {
                return 'This could not be done.';
            }
            if (reason === 'status') {
                return 'Something went wrong, so this may or may not have been done. ' +
                    'Refresh the page to see where it stands.';
            }
            if (reason === 'timeout') {
                return 'No answer came in time, so this may or may not have been done. ' +
                    'Refresh the page to see where it stands.';
            }
            if (reason === 'body' || reason === 'commands') {
                return 'This was sent, but its answer could not be shown. Refresh the page to see where it stands.';
            }
            return 'The connection was lost, so this may or may not have been done. ' +
                'Refresh the page to see where it stands.';
        }

        // The library's own toast, built here rather than from the server, since it is the server that failed. One
        // of each message, and only the newest few: a request repeated on a timer while the server is down keeps
        // its one notice up rather than stacking another each time. A notice stays until it is closed, as it may
        // come long after the click that caused it. The message goes in as text, never as html.
        var max_notices = 3;

        function transparent(el) {
            var colour = window.getComputedStyle(el).backgroundColor;
            return colour === 'transparent' || colour === 'rgba(0, 0, 0, 0)';
        }

        function show_notice(message) {
            if (!document.body) {
                on_ready(function () {
                    show_notice(message);
                });
                return;
            }
            var container = document.getElementById('ah-notices');
            if (!container) {
                container = document.createElement('div');
                container.id = 'ah-notices';
                // Placed inline, as toast_commands places its container, so it is placed with no stylesheet
                // ({% init_ajax %} loads the script alone). Above Bootstrap's own layers and a stack of modals.
                container.style.cssText = 'position: fixed; top: 10px; right: 10px; z-index: 2000; ' +
                    'max-width: calc(100% - 20px);';
                document.body.appendChild(container);
            }
            var shown = container.querySelectorAll('.ah-toast-content');
            for (var i = 0; i < shown.length; i++) {
                if (shown[i].textContent === message) {
                    return;
                }
            }
            var notice = document.createElement('div');
            notice.className = 'ah-toast ah-show ah-request-failed';
            notice.setAttribute('role', 'alert');
            notice.innerHTML = '<div class="ah-toast-body toast-danger"><div class="ah-toast-flex">' +
                '<div class="ah-toast-content"></div>' +
                '<button type="button" class="ah-close ah-close-sm" aria-label="Close">&times;</button>' +
                '</div></div>';
            var body = notice.querySelector('.ah-toast-body');
            var content = notice.querySelector('.ah-toast-content');
            var close = notice.querySelector('.ah-close');
            content.textContent = message;
            close.addEventListener('click', function () {
                notice.remove();
            });
            container.appendChild(notice);
            // Without ajax_helpers.css ({% init_ajax %} loads the script alone) the notice has no box of its own and
            // is bare text over the page, so it is given a plain one. Only then: a stylesheet's own look, a theme's
            // included, is left alone.
            if (transparent(notice) && transparent(body)) {
                notice.style.cssText = 'width: 350px; max-width: 100%; margin-bottom: 10px; font-size: 14px; ' +
                    'border: 1px solid #f5c6cb; border-radius: 4px; box-shadow: 0 4px 12px rgba(0, 0, 0, 0.1); ' +
                    'overflow: hidden;';
                body.style.cssText = 'padding: 12px; color: #721c24; background-color: #f8d7da;';
                body.firstElementChild.style.cssText = 'display: flex; align-items: flex-start;';
                content.style.cssText = 'flex-grow: 1; margin: 0 8px;';
                close.style.cssText = 'padding: 0; margin-left: 8px; background: transparent; border: 0; ' +
                    'font-size: 16px; font-weight: bold; line-height: 1; color: #000; opacity: 0.5; cursor: pointer;';
            }
            while (container.children.length > max_notices) {
                container.removeChild(container.firstElementChild);
            }
        }

        function send_form(form_id, extra_data, timeout, options) {
            if (timeout === undefined) {
                var timeout = 0
            }
            var data;
            if (form_id != null) {
                var form = document.getElementById(form_id);
                data = new FormData(form);
            } else {
                data = new FormData();
            }
            if (extra_data !== 'undefined') {
                for (var property in extra_data) {
                    data.append(property, extra_data[property]);
                }
            }
            ajax_helpers.post_data(ajax_helpers.window_location, data, timeout, options);
        }

        function contains_file(xhr) {
            var content_disposition = xhr.getResponseHeader('Content-Disposition');
            return typeof (content_disposition) == 'string' && content_disposition.indexOf('attachment') > -1;
        }

        function add_CSRF(xhr) {
            xhr.setRequestHeader("X-CSRFToken", getCookie('csrftoken'));
        }

        function download_blob(filename, blob) {
            if (navigator.msSaveOrOpenBlob) {
                navigator.msSaveOrOpenBlob(blob, filename);
            } else {
                var download_url = window.URL.createObjectURL(blob);
                var a = document.createElement('a');
                a.style.display = 'none';
                a.href = download_url;
                a.download = filename;
                document.body.appendChild(a);
                a.click();
                setTimeout(function(){ window.URL.revokeObjectURL(download_url); }, 3000);
            }
        }

        function download_file(xhr, response) {
            var filename, blob;
            var content_disposition = xhr.getResponseHeader('Content-Disposition');
            var filenameRegex = /filename[^;=\n]*=((['"]).*?\2|[^;\n]*)/;
            var matches = filenameRegex.exec(content_disposition);
            if (matches != null && matches[1]) filename = matches[1].replace(/['"]/g, '');
            if (typeof (response) === 'object') {
                blob = response;
            } else {
                blob = new Blob([response], {type: "octet/stream"});
            }
            download_blob(filename, blob);
            setTimeout(function(){ alert('your file has downloaded') }, 100);
        }

        // Reads a fetch Response body in the same way jQuery auto-detected it:
        // attachment -> blob, application/json -> parsed object, otherwise text.
        function dispatch_fetch(response, success, response_type, body_failed) {
            var headers = response.headers;
            // Stands in for the jqXHR jQuery handed success: the status as well as the headers, as
            // a caller reading xhr.status off it got before the fetch path existed.
            var fake_xhr = {
                status: response.status,
                statusText: response.statusText,
                getResponseHeader: function (name) {
                    return headers.get(name);
                }
            };
            var content_disposition = headers.get('Content-Disposition');
            var is_file = typeof content_disposition === 'string' && content_disposition.indexOf('attachment') > -1;
            var content_type = headers.get('Content-Type') || '';
            var body_promise;
            if (is_file || response_type === 'blob') {
                body_promise = response.blob();
            } else if (response_type === 'arraybuffer') {
                body_promise = response.arrayBuffer();
            } else if (content_type.indexOf('application/json') > -1) {
                body_promise = response.json();
            } else {
                body_promise = response.text();
            }
            return body_promise.then(function (body) {
                success(body, 'success', fake_xhr);
            }, body_failed);
        }

        // jQuery sent X-Requested-With only to its own origin. On a cross-origin request
        // a custom header makes the browser ask the other server first (a CORS
        // preflight). A URL that does not parse counts as cross-origin, as it did there.
        function same_origin(url) {
            try {
                return new URL(url, window.location.href).origin === window.location.origin;
            } catch (e) {
                return false;
            }
        }

        function fetch_request(config) {
            var method = config.method || 'get';
            var headers = {};
            // is_ajax() on the server routes on X-Requested-With, which jQuery sent, so
            // without it an ajax POST gets no response.
            if (same_origin(config.url)) {
                headers['X-Requested-With'] = 'XMLHttpRequest';
            }
            if (config.contentType) {
                headers['Content-Type'] = config.contentType;
            }
            if (method.toLowerCase() !== 'get') {
                headers['X-CSRFToken'] = getCookie('csrftoken');
            }
            var init = {
                method: method,
                headers: headers,
                credentials: 'same-origin',
            };
            if (config.body !== undefined) {
                init.body = config.body;
            }
            var timer;
            var timed_out = false;
            if (config.timeout) {
                var controller = new AbortController();
                init.signal = controller.signal;
                timer = window.setTimeout(function () {
                    timed_out = true;
                    controller.abort();
                }, config.timeout);
            }
            function stop_timer() {
                if (timer) clearTimeout(timer);
            }
            function failed(response, reason) {
                stop_timer();
                ajax_error();
                if (config.error) {
                    config.error(response, reason);
                } else if (!config.quiet) {
                    failed_unhandled(response, reason, method, config.url);
                }
            }
            fetch(config.url, init).then(function (response) {
                if (!response.ok) {
                    failed(response, 'status');
                    return;
                }
                // The response's own commands, when the caller gave no success (post_json puts
                // from_django in its place, and get_content always passes it): one that throws is
                // reported as 'commands', as post_data does. A caller's own success that throws is
                // only logged, by the catch below.
                var success = config.success || from_django;
                if (success === from_django) {
                    success = function (body, status, xhr) {
                        try {
                            from_django(body, status, xhr);
                        } catch (e) {
                            console.error(e);
                            failed(response, 'commands');
                        }
                    };
                }
                return dispatch_fetch(response, success, config.response_type, function () {
                    if (timed_out) {
                        failed(null, 'timeout');
                    } else {
                        failed(response, 'body');
                    }
                }).then(stop_timer);
            }, function () {
                failed(null, timed_out ? 'timeout' : 'network');
            }).catch(function (e) {
                stop_timer();
                ajax_error();
                console.error(e);
            });
        }

        // Uploads use XMLHttpRequest because fetch cannot report upload progress
        // and cannot run synchronously, both of which post_data supports.
        function post_data(url, data, timeout, options) {
            if (timeout === undefined) {
                var timeout = 0
            }
            var is_sync = options !== undefined && options.sync === true;
            var xhr = new XMLHttpRequest();
            xhr.open('post', url, !is_sync);
            add_CSRF(xhr);
            if (same_origin(url)) {
                xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
            }
            // A browser refuses a timeout on a synchronous request and throws, so it is
            // only set on an asynchronous one. jQuery ignored the timeout in that case too.
            if (timeout && !is_sync) {
                xhr.timeout = timeout;
            }
            if (options !== undefined && options.progress !== undefined) {
                xhr.upload.addEventListener('progress', function (e) {
                    if (e.lengthComputable) {
                        var percent = Math.round((e.loaded / e.total) * 100);
                        query_all(options.progress.selector).forEach(function (el) {
                            el.style.width = percent + '%';
                            el.textContent = percent + '%';
                        });
                    }
                });
            }
            var on_error = options !== undefined ? options.error : undefined;
            var quiet = options !== undefined && options.quiet;
            function failed(response, reason) {
                ajax_error();
                if (!on_error) {
                    if (!quiet) {
                        failed_unhandled(response, reason, 'post', url);
                    }
                    return;
                }
                try {
                    on_error(response, reason);
                } catch (e) {
                    console.error(e);
                }
            }
            xhr.onload = function () {
                if (xhr.status >= 200 && xhr.status < 300) {
                    dispatch_xhr(xhr, from_django, function () {
                        failed(xhr, 'body');
                    }, function () {
                        failed(xhr, 'commands');
                    });
                } else {
                    failed(xhr, 'status');
                }
            };
            xhr.onerror = function () {
                failed(null, 'network');
            };
            xhr.ontimeout = function () {
                failed(null, 'timeout');
            };
            try {
                xhr.send(data);
            } catch (e) {
                failed(null, 'network');
            }
        }

        // A command that throws while the response is processed is reported to commands_failed,
        // when there is one: post_data's caller may be holding its form until the response, and
        // without being told it would hold it for good.
        function dispatch_xhr(xhr, success, body_failed, commands_failed) {
            var content_type = xhr.getResponseHeader('Content-Type') || '';
            var body;
            try {
                if (contains_file(xhr)) {
                    body = xhr.response;
                } else if (content_type.indexOf('application/json') > -1) {
                    body = JSON.parse(xhr.responseText);
                } else {
                    body = xhr.responseText;
                }
            } catch (e) {
                body_failed();
                return;
            }
            try {
                success(body, 'success', xhr);
            } catch (e) {
                console.error(e);
                if (commands_failed) {
                    commands_failed();
                } else {
                    ajax_error();
                }
            }
        }

        // What jQuery's .val(value) did. A list selects every option of a <select> whose value is in it,
        // and checks a checkbox or radio whose value is; assigning it to .value instead turns it into
        // one string ("1,3,2"), which matches no option, so a multiple select was left with nothing.
        function set_element_value(el, val) {
            if (Array.isArray(val)) {
                var values = val.map(String);
                if (el.tagName === 'SELECT') {
                    Array.prototype.forEach.call(el.options, function (option) {
                        option.selected = values.indexOf(option.value) !== -1;
                    });
                    return;
                }
                if (el.type === 'checkbox' || el.type === 'radio') {
                    el.checked = values.indexOf(el.value) !== -1;
                    return;
                }
            }
            el.value = val === null || val === undefined ? '' : val;
        }

        function post_json(ajax_data, timeout) {
            if (timeout === undefined) {
                var timeout = 0
            }
            var url, data, success, error, quiet;
            var response_type = 'text';
            if (typeof (ajax_data) === 'object') {
                if (ajax_data.url !== undefined) {
                    url = ajax_data.url
                }
                data = ajax_data.data;
                if (ajax_data.success !== undefined) {
                    success = ajax_data.success
                }
                error = ajax_data.error;
                quiet = ajax_data.quiet;
                if (ajax_data.response_type !== undefined) {
                    response_type = ajax_data.response_type;
                }
            } else {
                data = ajax_data
            }

            if (success === undefined) {
                success = from_django
            }

            if (url === undefined) {
                url = ajax_helpers.window_location;
            }

            fetch_request({
                url: url,
                method: 'post',
                body: JSON.stringify(data),
                contentType: 'application/json',
                success: success,
                error: error,
                quiet: quiet,
                response_type: response_type,
                timeout: timeout,
            });
        }

        function from_django(form_response, status, xhr) {
            if (contains_file(xhr)) {
                download_file(xhr, form_response)
            } else if (typeof (form_response) == 'object') {
                process_commands(form_response)
            }
        }

        function get_content(url, store = true, error) {
            remove_tooltip();
            if (store) {
                history.pushState(null, "", url);
                window_location = url
            }
            fetch_request({
                url: url,
                method: 'get',
                success: from_django,
                error: error,
            });
        }

        window.addEventListener('popstate', function (e) {
            // The browser has already put the previous url in the address bar, so this must not push
            // it again - but window_location has to follow it, or a later post_json with no url of
            // its own is sent to the page we navigated away from, and its response is applied to
            // the page now on screen.
            window_location = window.location.href;
            get_content(window_location, false);
        });

        // How often a response paused by ajax_busy looks again: 100ms, unless the page sets
        // window.ajax_helpers_busy_poll_ms. A browser test can turn it down, since it acts
        // faster than a person and may start something new in the gap between the flag clearing
        // and the paused commands running.
        function busy_poll_ms() {
            var ms = window.ajax_helpers_busy_poll_ms;
            return typeof ms === 'number' && ms >= 0 ? ms : 100;
        }

        function process_commands(commands) {
            if (ajax_helpers.ajax_busy) {
                window.setTimeout(function () {
                    process_commands(commands)
                }, busy_poll_ms())
            } else {
                while (commands.length > 0) {
                    var command = commands.shift();
                    command_functions[command.function](command);
                    if (ajax_helpers.ajax_busy) {
                        window.setTimeout(function () {
                            process_commands(commands)
                        }, busy_poll_ms());
                        break;
                    }
                }
            }
        }

        var active_tooltip = null;
        var active_tooltip_element = null;
        var tooltip_hide_timer = null;
        var tooltip_resize_observer = null;

        function remove_tooltip() {
            if (tooltip_hide_timer) {
                clearTimeout(tooltip_hide_timer);
                tooltip_hide_timer = null;
            }
            if (tooltip_resize_observer) {
                tooltip_resize_observer.disconnect();
                tooltip_resize_observer = null;
            }
            if (active_tooltip) {
                active_tooltip.remove();
                active_tooltip = null;
                active_tooltip_element = null;
            }
        }

        // Left with a short delay, so the pointer can cross a gap between the element and its tip, or between
        // a button in the tip and a menu it opens just outside it.
        function remove_tooltip_soon() {
            if (tooltip_hide_timer) {
                clearTimeout(tooltip_hide_timer);
            }
            tooltip_hide_timer = window.setTimeout(remove_tooltip, 100);
        }

        function keep_tooltip() {
            if (tooltip_hide_timer) {
                clearTimeout(tooltip_hide_timer);
                tooltip_hide_timer = null;
            }
        }

        function position_tooltip(tip, target, placement) {
            var rect = target.getBoundingClientRect();
            var sx = window.pageXOffset, sy = window.pageYOffset;
            // The width is measured at the corner, where nothing narrows the tip, so placing it again finds the
            // same left. The height is measured once it is there: a tip the window's edge narrows wraps, taller.
            tip.style.top = '0';
            tip.style.left = '0';
            var tw = tip.offsetWidth;
            var left;
            if (placement === 'left') {
                left = rect.left + sx - tw;
            } else if (placement === 'right') {
                left = rect.right + sx;
            } else {
                left = rect.left + sx + rect.width / 2 - tw / 2;
            }
            tip.style.left = Math.round(left) + 'px';
            var th = tip.offsetHeight;
            var top;
            if (placement === 'top') {
                top = rect.top + sy - th;
            } else if (placement === 'left' || placement === 'right') {
                top = rect.top + sy + rect.height / 2 - th / 2;
            } else {
                top = rect.bottom + sy;
            }
            tip.style.top = Math.round(top) + 'px';
        }

        function tooltip(selector, function_name, placement, template) {
            placement = placement ? placement : "bottom";
            template = template ? template : '<div class="ah-tooltip" role="tooltip"><div class="ah-arrow"></div><div class="ah-tooltip-inner"></div></div>';
            document.querySelectorAll(selector).forEach(function (el) {
                var hovered = false;
                el.addEventListener('mouseenter', function () {
                    hovered = true;
                    if (active_tooltip && active_tooltip_element === el) {
                        // Back on its element before the tip has gone (the pointer crossing it between a button
                        // in the tip and a menu that button opened): the tip stays as it is, menu open.
                        keep_tooltip();
                        return;
                    }
                    var element_data = Object.assign({}, el.dataset);
                    element_data['tooltip'] = function_name;
                    ajax_helpers.post_json({
                        data: element_data,
                        success: function (data) {
                            // An answer that comes once the pointer has gone is dropped: shown then, the tip
                            // would stay up, as the pointer is never over it to leave it.
                            if (!hovered) {
                                return;
                            }
                            remove_tooltip();
                            var wrapper = document.createElement('div');
                            wrapper.innerHTML = template.trim();
                            var tip = wrapper.firstChild;
                            tip.classList.add('ah-tooltip-' + placement, 'ah-show');
                            // A template drawn for the 0.0.x client uses Bootstrap's tooltip classes:
                            // `.tooltip > .arrow + .tooltip-inner`. It still works here -- the content
                            // goes into `.tooltip-inner`, and Bootstrap's `.tooltip` is opacity 0 until
                            // it has `show`, with the arrow placed by `bs-tooltip-<placement>`.
                            if (tip.classList.contains('tooltip')) {
                                tip.classList.add('show', 'bs-tooltip-' + placement);
                            }
                            tip.style.position = 'absolute';
                            tip.style.top = '0';
                            tip.style.left = '0';
                            var inner = tip.querySelector('.ah-tooltip-inner') || tip.querySelector('.tooltip-inner') || tip;
                            document.body.appendChild(tip);
                            active_tooltip = tip;
                            active_tooltip_element = el;
                            // In the document first, so the content's scripts can find their elements by id.
                            set_html(inner, data);
                            if (active_tooltip !== tip) {
                                return;  // a script in the content removed it
                            }
                            position_tooltip(tip, el, placement);
                            // Placed again whenever its size changes: an image, or a script loaded from a url.
                            if (window.ResizeObserver) {
                                tooltip_resize_observer = new ResizeObserver(function () {
                                    // In the next frame: placing it here can change its size again, which
                                    // the browser reports as a ResizeObserver loop error.
                                    window.requestAnimationFrame(function () {
                                        if (active_tooltip === tip) {
                                            position_tooltip(tip, el, placement);
                                        }
                                    });
                                });
                                tooltip_resize_observer.observe(tip);
                            }
                            tip.addEventListener('mouseenter', keep_tooltip);
                            tip.addEventListener('mouseleave', remove_tooltip_soon);
                        },
                        // A tooltip that fails shows nothing, as before: it was asked for by a pointer passing
                        // over, which may have left already, and a notice would outlast the hover.
                        quiet: true
                    });
                });
                el.addEventListener('mouseleave', function () {
                    hovered = false;
                    remove_tooltip_soon();
                });
            });
        }

        function show_toast(id) {
            var el = document.getElementById(id);
            if (!el) {
                return;
            }
            var delay = parseInt(el.getAttribute('data-delay'), 10) || 500;
            var auto_hide = el.getAttribute('data-autohide') !== 'false';
            el.querySelectorAll('[data-dismiss="toast"]').forEach(function (btn) {
                btn.addEventListener('click', function () {
                    hide_toast(el);
                });
            });
            el.classList.remove('ah-hide');
            el.classList.add('ah-show');
            if (auto_hide) {
                window.setTimeout(function () {
                    hide_toast(el);
                }, delay);
            }
        }

        function hide_toast(el) {
            el.classList.remove('ah-show');
            el.classList.add('ah-hide');
        }

        function set_ajax_busy(status, pointer_wait) {
            if (typeof pointer_wait === 'undefined') {
                var pointer_wait = false
            }
            if (status === true) {
                ajax_helpers.ajax_busy = true;
                if (pointer_wait) {
                    document.documentElement.classList.add('wait')
                }
            } else {
                ajax_helpers.ajax_busy = false;
                if (pointer_wait) {
                    document.documentElement.classList.remove('wait')
                }
            }
        }

        // The commands that post, which take quiet: a command from the server cannot carry an error function.
        var posting_commands = ['ajax_post', 'element_count', 'get_attr', 'send_form'];

        // A timer's posts are not something the user did, and one that fails is made again at the next tick, so they
        // are quiet unless a command says otherwise: a server down for a moment (a restart, a laptop waking) does not
        // put up a notice on every page that polls it. That goes for the posts in the commands a tick runs in turn
        // (if_selector's, a timeout's), but not for those an `on` binds: they run when the user acts. Copies are
        // returned, so the timer's own commands are run afresh at each tick and never changed.
        function quiet_by_default(command) {
            if (command.function === 'on') {
                return command;
            }
            var quieter = {};
            if (posting_commands.indexOf(command.function) !== -1 && command.quiet === undefined) {
                quieter.quiet = true;
            }
            ['commands', 'else_commands'].forEach(function (key) {
                if (Array.isArray(command[key])) {
                    quieter[key] = command[key].map(quiet_by_default);
                }
            });
            return Object.keys(quieter).length ? Object.assign({}, command, quieter) : command;
        }

        var command_functions = {
            null: function (){
            },

            element_count: function(command){
                command.data.count = query_all(command.selector).length;
                ajax_helpers.post_json({url:command.url, data: command.data, quiet: command.quiet});
            },

            get_attr: function(command){
                var el = query_all(command.selector)[0];
                command.data.val = el ? el.getAttribute(command.attr) : undefined;
                ajax_helpers.post_json({url:command.url, data: command.data, quiet: command.quiet});
            },

            timeout: function (command){
                window.setTimeout(function () {
                    ajax_helpers.process_commands(command.commands)
                }, command.time)
            },

            timer: function (command) {
                var timer = window.setInterval(function () {
                    if (command.always || document.visibilityState === "visible") {
                        ajax_helpers.process_commands(command.commands.map(quiet_by_default));
                    }
                }, command.interval);
                if (command.store !== undefined){
                    if (set_intervals[command.store] === undefined){
                        set_intervals[command.store] = [timer]
                    } else{
                        set_intervals[command.store].push(timer)
                    }
                }
            },

            clear_timers: function(command){
                if (set_intervals[command.store] !== undefined) {
                    for (var i = 0; i < set_intervals[command.store].length; i++) {
                        clearTimeout(set_intervals[command.store][i]);
                    }
                    set_intervals[command.store] = [];
                }
            },

            ajax_post: function (command) {
                ajax_helpers.post_json({url:command.url, data: command.data, quiet: command.quiet})
            },

            send_form: function(command){
                // The command's own keys go with the form, as they always have, apart from quiet: that is the
                // library's, not the server's.
                var extra_data = Object.assign({}, command);
                delete extra_data.quiet;
                ajax_helpers.send_form(command.form_id, extra_data, 0, {quiet: command.quiet})
            },

            onload: function (command) {
                on_ready(function () {
                    ajax_helpers.process_commands(command.commands);
                });
            },

            delay: function (command) {
                ajax_helpers.ajax_busy = true;
                window.setTimeout(function () {
                    ajax_helpers.ajax_busy = false
                }, command.time)
            },

            save_file: function (command) {
                var byte_chars = atob(command.data);
                var byte_numbers = [];
                for (var i = 0; i < byte_chars.length; i++) {
                    byte_numbers.push(byte_chars.charCodeAt(i))
                }
                var byte_array = new Uint8Array(byte_numbers);
                var blob = new Blob([byte_array], {type: "octet/stream"});
                download_blob(command.filename, blob)
            },

            on: function(command){
                query_all(command.selector).forEach(function (el) {
                    command.event.split(' ').forEach(function (event_name) {
                        el.addEventListener(event_name, function (e) {
                            if (command.keys) {
                                if (command.keys.includes(e.key)) {
                                    if (command.prevent_default) {
                                        e.preventDefault();
                                    }
                                    ajax_helpers.process_commands([...command.commands])
                                }
                            } else {
                                if (command.prevent_default) {
                                    e.preventDefault();
                                }
                                ajax_helpers.process_commands([...command.commands])
                            }
                        });
                    });
                });
            },

            stop_propagation: function (command) {
                query_all(command.selector).forEach(function (el) {
                    command.event.split(' ').forEach(function (event_name) {
                        el.addEventListener(event_name, function (e) {
                            e.stopPropagation();
                        });
                    });
                });
            },

            set_prop: function (command) {
                query_all(command.selector).forEach(function (el) {
                    el[command.prop] = command.val;
                });
            },

            set_attr: function (command) {
                query_all(command.selector).forEach(function (el) {
                    el.setAttribute(command.attr, command.val);
                });
            },

            set_value: function (command) {
                query_all(command.selector).forEach(function (el) {
                    set_element_value(el, command.val);
                });
            },

            set_css: function (command) {
                query_all(command.selector).forEach(function (el) {
                    el.style.setProperty(command.prop, command.val);
                });
            },

            append_to: function(command) {
                query_all(command.selector).forEach(function (target) {
                    var tmp = document.createElement('div');
                    tmp.innerHTML = command.html;
                    var added = [];
                    while (tmp.firstChild) {
                        added.push(target.appendChild(tmp.firstChild));
                    }
                    added.forEach(function (node) {
                        if (node.nodeType === 1) {
                            activate_scripts(node);
                        }
                    });
                });
            },

            remove: function (command){
                query_all(command.selector).forEach(function (el) {
                    el.remove();
                });
            },

            html: function (command) {
                remove_tooltip();
                query_all(command.selector).forEach(function (el) {
                    var target = command.parent === true ? el.parentElement : el;
                    set_html(target, command.html);
                });
            },

            reload: function () {
                ajax_helpers.ajax_busy = true;
                location.reload();
            },

            redirect: function (command) {
                if (command.new_tab) {
                    window.open(command.url, '_blank');
                } else {
                    window.location.href = command.url;
                }
            },

            message: function (command) {
                alert(command.text);
            },

            replace_with: function (command) {
                query_all(command.selector).forEach(function (el) {
                    var target = command.parent === true ? el.parentElement : el;
                    var tmp = document.createElement('div');
                    tmp.innerHTML = command.html;
                    var nodes = Array.prototype.slice.call(tmp.childNodes);
                    nodes.forEach(function (node) {
                        target.parentNode.insertBefore(node, target);
                    });
                    target.remove();
                    nodes.forEach(function (node) {
                        if (node.nodeType === 1) {
                            activate_scripts(node);
                        }
                    });
                });
            },

            console_log: function (command) {
                console.log(command.text);
            },

            focus: function (command) {
                var el = query_all(command.selector)[0];
                if (el) {
                    el.focus();
                }
            },

            clipboard: function(command){
                navigator.clipboard.writeText(command.text);
            },

            if_selector: function (command) {
                var elements = query_all(command.selector);
                var matched;
                if (command.is_visible) {
                    matched = false;
                    elements.forEach(function (el) {
                        if (is_visible(el)) {
                            matched = true;
                        }
                    });
                } else {
                    matched = elements.length > 0;
                }
                if (matched) {
                    ajax_helpers.process_commands([...command.commands])
                } else if (command.else_commands !== undefined) {
                    ajax_helpers.process_commands([...command.else_commands])
                }
            },

            if_not_selector: function (command) {
                var elements = query_all(command.selector);
                var matched;
                if (command.is_visible) {
                    matched = elements.length === 0;
                    elements.forEach(function (el) {
                        if (!is_visible(el)) {
                            matched = true;
                        }
                    });
                } else {
                    matched = elements.length === 0;
                }
                if (matched) {
                    ajax_helpers.process_commands([...command.commands])
                } else if (command.else_commands !== undefined) {
                    ajax_helpers.process_commands([...command.else_commands])
                }
            },

            upload_file: function (command) {
                var file, file_data;
                var index = command.index !== undefined ? command.index : 0;
                var form_data = {
                    upload: 'files',
                    index: index,
                };
                if (command.upload_params !== undefined) {
                    form_data.upload_params = JSON.stringify(command.upload_params);
                }
                if (command.drag_drop !== undefined) {
                    file = ajax_helpers.drag_drop_files[command.drag_drop][index];
                    form_data.file_info = JSON.stringify(ajax_helpers.file_info(ajax_helpers.drag_drop_files[command.drag_drop]));
                    form_data.drag_drop = command.drag_drop;
                } else {
                    file = query_all(command.selector)[0].files[index];
                    form_data.file_info = JSON.stringify(ajax_helpers.file_info(command.selector));
                    form_data.selector = command.selector;
                }
                if (command.start !== undefined || command.end !== undefined) {
                    form_data.start = command.start !== undefined ? command.start : 0;
                    form_data.end = command.end !== undefined ? command.end : file.size;
                    file_data = file.slice(form_data.start, form_data.end);
                } else {
                    file_data = file;
                }
                form_data.ajax_modal_file = file_data;
                ajax_helpers.send_form(null, form_data, 0, command.options)
            },

            start_websocket: function(command) {
                var sockets = ajax_helpers._websockets || (ajax_helpers._websockets = {});
                var url = command.ws_url;

                // One socket per page per ws_url. If we already hold one that's
                // connecting or open, reuse it — repeat calls (page re-render, an
                // ajax html-swap re-running the tail block, a per-row refresh) must
                // NOT stack additional connections. Previously every call opened a
                // fresh WebSocket and every close/error spun up its own immortal
                // reconnect loop, so sockets accumulated without bound.
                var existing = sockets[url];
                if (existing && (existing.readyState === WebSocket.CONNECTING || existing.readyState === WebSocket.OPEN)) {
                    return existing;
                }

                var ws_scheme = window.location.protocol == "https:" ? "wss" : "ws";
                var helperSocket = new WebSocket(ws_scheme + "://" + window.location.host + url);
                sockets[url] = helperSocket;

                helperSocket.onopen = function (e) {
                    console.log("Successfully connected to the WebSocket.");
                }

                helperSocket.onclose = function (e) {
                    // Only the currently-registered socket owns the reconnect loop,
                    // so a superseded/duplicate socket closing can never spawn a
                    // second loop.
                    if (sockets[url] !== helperSocket) {
                        return;
                    }
                    delete sockets[url];
                    console.log("WebSocket connection closed unexpectedly. Trying to reconnect in 2s...");
                    setTimeout(function () {
                        console.log("Reconnecting...");
                        command_functions['start_websocket'](command);
                    }, 2000);
                };

                helperSocket.onmessage = function (e) {
                    const commands = JSON.parse(e.data)
                    ajax_helpers.process_commands(commands.commands);
                }

                helperSocket.onerror = function (err) {
                    console.log("WebSocket encountered an error: " + err.message);
                    console.log("Closing the socket.");
                    helperSocket.close();
                }
                return helperSocket;
            }
        };

        function file_info(selector) {
            var files;
            if (typeof (selector) === "string") {
                files = query_all(selector)[0].files
            } else {
                files = selector
            }
            var fi = [];
            for (var f = 0; f < files.length; f++) {
                fi.push({name: files[f].name, size: files[f].size})
            }
            return fi
        }

        function upload_file(selector, upload_params) {
            ajax_helpers.post_json({
                data: {
                    start_upload: 'files',
                    files: file_info(selector),
                    selector: selector,
                    upload_params: upload_params
                }
            })
        }

        var drag_drop = function (container_id, upload_params, upload_function) {
            var dropArea = query_all(container_id)[0];
            if (!dropArea) {
                return;
            }
            if (upload_function === undefined) {
                upload_function = handle_files;
            }
            ['dragenter', 'dragover'].forEach(function (event_name) {
                dropArea.addEventListener(event_name, function (e) {
                    e.preventDefault();
                    dropArea.classList.add('drag_highlight');
                });
            });
            ['dragleave', 'drop'].forEach(function (event_name) {
                dropArea.addEventListener(event_name, function (e) {
                    e.preventDefault();
                    dropArea.classList.remove('drag_highlight');
                });
            });
            dropArea.addEventListener('drop', function (e) {
                var dt = e.dataTransfer;
                upload_function(dt.files, dropArea);
            });

            function handle_files(files, element) {
                ajax_helpers.drag_drop_files.push(files);
                var data = {
                    start_upload: 'files',
                    files: file_info(files),
                    drag_drop: ajax_helpers.drag_drop_files.length - 1
                };
                var element_id = element.getAttribute('id');
                if (upload_params !== undefined && upload_params !== null) {
                    data.upload_params = upload_params
                }
                if (element_id !== undefined && element_id !== null) {
                    if (data.upload_params === undefined) {
                        data.upload_params = {element_id: element_id}
                    } else {
                        data.upload_params.element_id = element_id
                    }
                }
                ajax_helpers.post_json({
                    data: data
                });
            }
        };

        return {
            getCookie,
            get_content,
            window_location,
            post_json,
            send_form,
            post_data,
            command_functions,
            process_commands,
            tooltip,
            remove_tooltip,
            show_toast,
            ajax_busy,
            set_ajax_busy,
            upload_file,
            file_info,
            drag_drop,
            drag_drop_files,
            request_failed,
        }
    }()
}
