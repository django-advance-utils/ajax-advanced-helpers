[![PyPI version](https://img.shields.io/pypi/v/ajax-advanced-helpers)](https://pypi.org/project/ajax-advanced-helpers/)

# ajax-advanced-helpers

A fork of Ian Jones's [django-ajax-helpers](https://github.com/jonesim/ajax-helpers), maintained
by [django-advance-utils](https://github.com/django-advance-utils) with Ian's agreement so that releases
can be cut as the downstream libraries and django-advanced-report-builder need them. The Python package
is still `ajax_helpers`, so existing imports and `INSTALLED_APPS` entries do not change; only the
pip name does.

A Django library for building interactive AJAX-driven pages. Send commands from Django views to the browser and handle button clicks, tooltips, file uploads, and more — all without writing custom JavaScript.

## Installation

```bash
pip install ajax-advanced-helpers
```

Add to `INSTALLED_APPS`:

```python
INSTALLED_APPS = [
    ...
    'ajax_helpers',
]
```

## Quick Start

### 1. Include the JavaScript

In your base template:

```html
{% load ajax_helpers %}
{% lib_include 'ajax_helpers' %}
```

This loads jQuery, Popper.js and the ajax_helpers JavaScript.

Alternatively, if you already have jQuery loaded:

```html
{% load ajax_helpers %}
{% init_ajax %}
```

### 2. Add the Mixin to Your View

```python
from ajax_helpers.mixins import AjaxHelpers

class MyView(AjaxHelpers, TemplateView):
    template_name = 'my_template.html'
```

### 3. Handle a Button Click

```python
class MyView(AjaxHelpers, TemplateView):
    template_name = 'my_template.html'

    def button_save(self, **kwargs):
        # Do something...
        return self.command_response('reload')
```

```html
{% load ajax_helpers %}
{% ajax_button "Save" "save" "primary" %}
```

Clicking the button sends an AJAX POST to the view which calls `button_save()`, and the returned `reload` command refreshes the page.

## How It Works

Ajax Helpers uses a **command pattern** — Django views return JSON arrays of command objects, which the JavaScript client executes in sequence.

```
Browser                              Django View
  │                                      │
  │  POST {button: "save"}               │
  ├─────────────────────────────────────►│
  │                                      │  button_save() called
  │  [{function: "reload"}]              │
  │◄─────────────────────────────────────┤
  │                                      │
  │  Executes: location.reload()         │
  └──────────────────────────────────────┘
```

---

## Python API

### `AjaxHelpers` Mixin

The core mixin for AJAX-enabled views. Mix it into any Django class-based view.

```python
from ajax_helpers.mixins import AjaxHelpers

class MyView(AjaxHelpers, TemplateView):
    ...
```

#### Command Methods

| Method | Description |
|--------|-------------|
| `add_command(function_name, **kwargs)` | Append a command to the response queue |
| `command_response(function_name=None, **kwargs)` | Add optional final command and return the `JsonResponse` |
| `add_page_command(function_name, **kwargs)` | Add a command that runs on page load |
| `get_page_commands()` | Override to return a list of page load commands |

**Building responses:**

```python
# Single command
return self.command_response('reload')

# Single command with parameters
return self.command_response('redirect', url='/dashboard/')

# Multiple commands
self.add_command('message', text='Saved!')
self.add_command('delay', time=1000)
return self.command_response('reload')

# Return accumulated commands without adding another
self.add_command('html', selector='#status', html='<b>Done</b>')
return self.command_response()
```

**Page load commands** (executed when the page first renders):

```python
def get_page_commands(self):
    return [
        ajax_command('on', selector='#my-input', event='keyup',
                     keys=['Enter'], commands=[
                         ajax_command('ajax_post', data={'button': 'search'})
                     ])
    ]
```

#### Request Routing

AJAX POST requests are automatically routed to handler methods based on the request data.

**Button handlers** — when the POST data contains `{button: "name"}`:

```python
def button_save(self, **kwargs):
    return self.command_response('reload')

def button_delete(self, pk, **kwargs):
    # pk comes from the POST data
    return self.command_response('message', text=f'Deleted {pk}')
```

**Tooltip handlers** — when the POST data contains `{tooltip: "name"}`:

```python
def tooltip_info(self, **kwargs):
    html = render_to_string('my_tooltip.html', kwargs)
    return HttpResponse(html)
```

The html goes into the tooltip as it is. Any `<script>` in it runs once the tooltip is on the page, so content
that sets itself up with a script, such as a dropdown menu, works in a tooltip as it does in an html command.
A script runs each time the tooltip is shown, so it should bind only to elements inside the tooltip: whatever
it adds to the document or the window stays after the tooltip has gone. An answer that comes after the pointer
has left the element is not shown.

**Timer handlers** — when the POST data contains `{timer: "name"}`:

```python
def timer_refresh(self, **kwargs):
    return self.command_response('html', selector='#count', html=str(get_count()))
```

**Ajax method handlers** — when the POST data contains `{ajax_method: "name"}`:

```python
from ajax_helpers.mixins import ajax_method

@ajax_method
def calculate(self, value1, value2):
    result = int(value1) + int(value2)
    return self.command_response('html', selector='#result', html=str(result))
```

Methods must be decorated with `@ajax_method` to be callable via this route.

**Custom command types** — extend `ajax_commands` to add your own routing:

```python
class MyView(AjaxHelpers, TemplateView):
    ajax_commands = ['button', 'tooltip', 'timer', 'ajax', 'action']

    def action_archive(self, **kwargs):
        # Called when POST contains {action: "archive"}
        ...
```

#### Permission checks

Name a function in `settings.DJANGO_ADVANCED_PERMISSION_CHECK` and it is asked before the named
ajax handlers below run:

```python
DJANGO_ADVANCED_PERMISSION_CHECK = 'myproject.permissions.check'

def check(request, kind, name, obj=None):
    # ('button', 'approve') before button_approve, ('ajax_method', 'save') before an @ajax_method,
    # ('form', form_id), ('upload', name), ('file_upload', 'ajax_file'); obj is the view
    return True
```

A refused request gets a 200 response carrying a `message` command instead of running the handler
(a refused tooltip gets the message as text); an error status would reach the page only as a
generic failure. Override `check_ajax_permission(kind, name)` or `refuse_ajax(kind, name)` on a view
to decide or answer there instead. The check must not raise.

Only named handlers are asked. A post that falls through to the view's own `post()` -- a form
submitted to a `FormView`, which is how a django-advanced-modals modal saves -- is not; gate those in
the view (django-advanced-modals asks the same check in its `dispatch`). With the setting unset
everything runs. django-advanced-modals and django-advanced-datatables read the same setting, each
with a `kind` of its own.

#### Which handler answered a request

Every handler a page calls is reached by a POST to the page's own url, so the url does not say which
one ran. Once this library has chosen a named handler, it has been permitted and its arguments read,
and just before it runs, two attributes are set on the request:

- `request.ajax_handler`, the method's name: `button_approve`, `tooltip_help`, `action_archive` for a
  custom command type, `save` for an `@ajax_method`, `form_<form_id>`, `upload_<name>` or
  `file_upload`. One method reached two ways (as the `button` command `save` and as an
  `@ajax_method` named `button_save`) is one handler, with one name.
- `request.ajax_handler_kind`, the route that reached it: the command (`button`, `tooltip`, `action`),
  `ajax_method`, `form`, `upload` or `file_upload`.

A middleware or a log can read them once the view has answered. They go on the underlying
`HttpRequest` when a view is handed a wrapper of one (a REST framework `Request`). They are not set on
a GET, on a refused request, on a handler that does not exist, or on a post that falls through to the
view's own `post()`. That includes a post a sister package answers in its own `post()` before this
library dispatches, such as a datatable's fetch of its rows; a handler such a package reaches through
`AjaxHelpers` (a modal's buttons, a table's `row` commands) is named as any other. A handler that
dispatches the same request again is named over by the inner one.

```python
class HandlerLogMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        response = self.get_response(request)
        handler = getattr(request, 'ajax_handler', None)
        if handler:
            logger.info('%s (%s) answered %s', handler, request.ajax_handler_kind, request.path)
        return response
```

### `ajax_command()` Utility

Build command dicts for use with `add_command()` or in nested command lists.

```python
from ajax_helpers.utils import ajax_command

cmd = ajax_command('html', selector='#content', html='<p>Hello</p>')
# Returns: {'function': 'html', 'selector': '#content', 'html': '<p>Hello</p>'}
```

### `toast_commands()` Utility

Generate commands to show a Bootstrap toast notification.

```python
from ajax_helpers.utils import toast_commands

self.add_command(toast_commands(
    text='Record saved successfully',
    header='Success',
    position='top-right',      # top-left, top-right, bottom-left, bottom-right
    auto_hide=True,
    delay=4000,
    font_awesome='fas fa-check',
))
return self.command_response()
```

| Parameter | Default | Description |
|-----------|---------|-------------|
| `text` | *required* | Toast body text |
| `header` | `None` | Toast header text |
| `header_small` | `None` | Small text in header |
| `position` | `'bottom-right'` | Corner position |
| `auto_hide` | `True` | Auto-dismiss the toast |
| `delay` | `4000` | Milliseconds before auto-hide |
| `font_awesome` | `None` | Icon class for header |
| `template_name` | `'ajax_helpers/toast.html'` | Override toast template |
| `header_classes` | `''` | Extra CSS classes for header |
| `body_classes` | `''` | Extra CSS classes for body |

### `is_ajax()` Utility

Check if a request is an AJAX request.

```python
from ajax_helpers.utils import is_ajax

if is_ajax(request):
    ...
```

---

## JavaScript Commands Reference

Commands are sent from Python and executed in the browser. Use them with `command_response()` or `add_command()`.

### Page Navigation

#### `reload`
Reload the current page.

```python
return self.command_response('reload')
```

#### `redirect`
Navigate to a URL, optionally in a new tab.

```python
# Same tab
return self.command_response('redirect', url='/dashboard/')

# New tab
return self.command_response('redirect', url='/report/', new_tab=True)
```

| Parameter | Type | Description |
|-----------|------|-------------|
| `url` | string | The URL to navigate to |
| `new_tab` | bool | If truthy, opens in a new browser tab |

### DOM Manipulation

#### `html`
Set the inner HTML of an element.

```python
self.add_command('html', selector='#content', html='<p>Updated</p>')
```

| Parameter | Type | Description |
|-----------|------|-------------|
| `selector` | string | jQuery selector |
| `html` | string | HTML content to set |
| `parent` | bool | If `True`, targets the parent element |

#### `replace_with`
Replace element(s) with new HTML.

```python
self.add_command('replace_with', selector='#old-row', html='<tr>...</tr>')
```

| Parameter | Type | Description |
|-----------|------|-------------|
| `selector` | string | jQuery selector |
| `html` | string | Replacement HTML |
| `parent` | bool | If `True`, replaces the parent element |

#### `append_to`
Append HTML as a child of the target element.

```python
self.add_command('append_to', selector='#list', html='<li>New item</li>')
```

| Parameter | Type | Description |
|-----------|------|-------------|
| `selector` | string | jQuery selector for the container |
| `html` | string | HTML to append |

#### `remove`
Remove element(s) from the DOM.

```python
self.add_command('remove', selector='#obsolete')
```

### Element Properties

#### `set_value`
Set the value of an input element.

```python
self.add_command('set_value', selector='#my-input', val='Hello')
```

#### `set_attr`
Set an HTML attribute.

```python
self.add_command('set_attr', selector='#link', attr='href', val='/new-url/')
```

#### `set_prop`
Set a DOM property.

```python
self.add_command('set_prop', selector='#checkbox', prop='checked', val=True)
```

#### `set_css`
Set a CSS property.

```python
self.add_command('set_css', selector='#box', prop='background-color', val='red')
```

#### `focus`
Set focus on an element.

```python
self.add_command('focus', selector='#name-input')
```

### User Feedback

#### `message`
Show a browser alert dialog.

```python
return self.command_response('message', text='Something went wrong')
```

#### `console_log`
Log a message to the browser console.

```python
self.add_command('console_log', text='Debug: value is 42')
```

#### `clipboard`
Copy text to the clipboard.

```python
return self.command_response('clipboard', text='Copied content')
```

### Timing

#### `delay`
Pause command processing for a given time. Sets `ajax_busy` to prevent overlapping requests.

```python
self.add_command('delay', time=500)
self.add_command('reload')
return self.command_response()
```

| Parameter | Type | Description |
|-----------|------|-------------|
| `time` | int | Milliseconds to delay |

#### `timeout`
Execute nested commands after a delay.

```python
return self.command_response('timeout', time=2000, commands=[
    ajax_command('message', text='2 seconds later!')
])
```

| Parameter | Type | Description |
|-----------|------|-------------|
| `time` | int | Milliseconds to wait |
| `commands` | list | Commands to execute after the delay |

#### `timer`
Execute nested commands repeatedly at an interval.

```python
self.add_page_command('timer', interval=5000, commands=[
    ajax_command('ajax_post', url='/api/status/', data={'timer': 'refresh'})
], store='status_timer')
```

| Parameter | Type | Description |
|-----------|------|-------------|
| `interval` | int | Milliseconds between executions |
| `commands` | list | Commands to execute each interval |
| `always` | bool | Run even when the tab is not visible |
| `store` | string | Name for the timer (for later clearing) |

The posts its `ajax_post`, `element_count`, `get_attr` and `send_form` commands make are quiet: one that
fails shows nothing, and the next tick posts again. A server down for a moment does not put up a notice on
every page that polls it. That includes the posts in the `commands` and `else_commands` a tick runs, such
as an `if_selector`'s or a `timeout`'s, but not those an `on` binds, which run when the user acts. Give a
command `quiet=False` to have the user told (see
[`ajax_helpers.request_failed`](#ajax_helpersrequest_failedresponse-reason-request)).

#### `clear_timers`
Stop all timers stored under a given name.

```python
self.add_command('clear_timers', store='status_timer')
```

### Conditional Execution

#### `if_selector`
Execute commands if a selector matches elements (optionally checking visibility).

```python
self.add_command('if_selector', selector='#panel', commands=[
    ajax_command('html', selector='#panel', html='Updated')
], else_commands=[
    ajax_command('console_log', text='Panel not found')
])
```

| Parameter | Type | Description |
|-----------|------|-------------|
| `selector` | string | jQuery selector to test |
| `commands` | list | Commands if selector matches |
| `else_commands` | list | Commands if selector does not match |
| `is_visible` | bool | Also require the element to be visible |

#### `if_not_selector`
Execute commands if a selector does **not** match (inverse of `if_selector`).

```python
self.add_command('if_not_selector', selector='#toast-container', commands=[
    ajax_command('append_to', selector='body', html='<div id="toast-container"></div>')
])
```

### Event Binding

#### `on`
Bind an event handler that executes commands.

```python
self.add_page_command('on', selector='#search', event='keyup',
    keys=['Enter'], prevent_default=True, commands=[
        ajax_command('ajax_post', data={'button': 'search'})
    ]
)
```

| Parameter | Type | Description |
|-----------|------|-------------|
| `selector` | string | jQuery selector |
| `event` | string | DOM event name (e.g. `'click'`, `'keyup'`) |
| `commands` | list | Commands to execute on event |
| `keys` | list | Only trigger for these key values (for keyboard events) |
| `prevent_default` | bool | Call `e.preventDefault()` |

#### `stop_propagation`
Prevent event propagation on an element.

```python
self.add_page_command('stop_propagation', selector='.inner-btn', event='click')
```

### AJAX Requests

#### `ajax_post`
Send a JSON POST request to a URL.

```python
self.add_command('ajax_post', url='/api/action/', data={'key': 'value'})
```

| Parameter | Type | Description |
|-----------|------|-------------|
| `url` | string | Target URL |
| `data` | dict | JSON data to send |
| `quiet` | bool | Show nothing if it fails (as `post_json`'s `quiet`); `element_count`, `get_attr` and `send_form` take it too |

#### `send_form`
Submit a form via AJAX.

```python
self.add_command('send_form', form_id='my-form')
```

The command's other keys are posted with the form. `quiet` is not: it is the library's, as for `ajax_post`.

### File Operations

#### `save_file`
Trigger a file download from base64-encoded data.

```python
import base64
data = base64.b64encode(file_bytes).decode()
return self.command_response('save_file', data=data, filename='report.pdf')
```

| Parameter | Type | Description |
|-----------|------|-------------|
| `data` | string | Base64-encoded file content |
| `filename` | string | Download filename |

#### `upload_file`
Used internally by the file upload system. See [File Uploads](#file-uploads).

### Data Retrieval

#### `element_count`
Count matching elements and POST the count back to a URL.

```python
self.add_command('element_count', selector='.item', data={'type': 'items'}, url='/api/count/')
```

#### `get_attr`
Get an element's attribute value and POST it back to a URL.

```python
self.add_command('get_attr', selector='#target', attr='data-id', data={}, url='/api/receive/')
```

### WebSocket

#### `start_websocket`
Open a WebSocket connection. See [WebSockets](#websockets).

```python
self.add_page_command('start_websocket', ws_url='/helpers/gn-my_channel/')
```

### No-op

#### `null`
Do nothing. Useful as a placeholder response.

```python
return self.command_response('null')
```

---

## Template Tags

Load with `{% load ajax_helpers %}`.

### `{% lib_include %}`
Include CSS and JavaScript libraries.

```html
{% lib_include 'ajax_helpers' %}
```

Options: `cdn=True/False`, `module=True/False`, `version='x.y.z'`.

### `{% init_ajax %}`
Include just the ajax_helpers.js script (when you already have jQuery loaded).

```html
{% init_ajax %}
```

### `{% ajax_button %}`
Render a button that sends a button command via AJAX.

```html
{% ajax_button "Save" "save" "primary" %}
{% ajax_button "Delete" "delete" css_class="btn btn-sm btn-danger" %}
```

Arguments: `text`, `name`, `bootstrap_style` (default `'primary'`), `css_class` (overrides bootstrap_style). Extra kwargs are passed as POST data.

### `{% ajax_method_button %}`
Render a button that calls an `@ajax_method`.

```html
{% ajax_method_button "Calculate" "calculate" "success" value1="10" value2="20" %}
```

### `{% button_javascript %}`
Output just the JavaScript for a button click (for use in custom `onclick` handlers).

```html
<button class="btn btn-primary" onclick='{% button_javascript "save" pk=object.pk %}'>Save</button>
```

### `{% post_json_js %}`
Output JavaScript for posting JSON data. Supports named URLs and blob responses.

```html
<button onclick='{% post_json_js url_name="my_api" blob=True action="export" %}'>Export</button>
```

### `{% send_form %}`
Output JavaScript to submit a form via AJAX.

```html
<button onclick='{% send_form "my_form" extra_param="value" %}'>Submit</button>
```

### `{% send_form_button %}`
Render a button that submits a form.

```html
{% send_form_button "Submit" "my_form" "success" %}
```

### `{% upload_file %}`
Render a file upload widget with optional drag-and-drop and progress bar.

```html
{% upload_file "Choose File" "primary" drag_drop="default" progress=True %}
{% upload_file text="Upload" width="200px" height="100px" %}
```

| Argument | Default | Description |
|----------|---------|-------------|
| `text` | `'Upload File'` | Button text |
| `bootstrap_style` | `'primary'` | Bootstrap button style |
| `css_class` | `None` | Override CSS class |
| `drag_drop` | `None` | Enable drag-and-drop (set to `'default'`) |
| `width` | `None` | Drag-drop zone width |
| `height` | `None` | Drag-drop zone height |
| `progress` | `False` | Show progress bar |

### `{% tooltip_init %}`
Initialise AJAX-loaded tooltips on elements.

```html
{% tooltip_init '.has-tooltip' 'info' 'bottom' %}
```

Arguments: `selector`, `function_name`, `placement` (optional), `template` (optional).

### `{% ajax_timer %}`
Set up a periodic timer that POSTs to the view.

```html
{% ajax_timer "refresh" 5000 %}
```

Arguments: `name`, `interval_ms`. Its posts are quiet, as a [`timer`](#timer)'s are: one that fails shows
nothing, and the next posts again.

---

## File Uploads

Use `AjaxFileUploadMixin` for uploading files with progress tracking.

### View Setup

```python
from ajax_helpers.mixins import AjaxHelpers, AjaxFileUploadMixin

class MyUploadView(AjaxFileUploadMixin, AjaxHelpers, TemplateView):
    template_name = 'upload.html'

    def upload_files(self, name, size, file, **kwargs):
        # Called for each uploaded file
        # name: original filename
        # size: file size in bytes
        # file: Django UploadedFile
        save_uploaded_file(file, name)

    def upload_completed(self):
        self.add_command('message', text='All files uploaded')
        return self.command_response('reload')
```

### Template

```html
{% load ajax_helpers %}
{% upload_file "Upload Files" "primary" progress=True %}
```

### Drag and Drop

```html
{% upload_file "Drop files here" drag_drop="default" width="300px" height="200px" progress=True %}
```

### Configuration

| Attribute | Default | Description |
|-----------|---------|-------------|
| `upload_key` | `'ajax_modal_file'` | Form field name for uploaded file |
| `single_progress_bar` | `True` | Use one progress bar for all files |

---

## Celery Task Integration

Use `AjaxTaskMixin` to start Celery tasks and poll for results.

```python
from ajax_helpers.mixins import AjaxHelpers, AjaxTaskMixin
from myapp.tasks import generate_report

class ReportView(AjaxTaskMixin, AjaxHelpers, TemplateView):
    template_name = 'report.html'
    tasks = {'report': generate_report}
    refresh_ms = 1000  # poll every second (default: 600ms)

    def button_generate(self, **kwargs):
        return self.start_task('report', task_kwargs={'user_id': self.request.user.id})

    def task_state_success(self, task_result, task_name, **kwargs):
        self.add_command('message', text='Report ready!')
        return self.command_response('reload')

    def task_state_failure(self, task_result, task_name, **kwargs):
        return self.command_response('message', text='Report generation failed')

    def task_progress(self, info):
        # Called on each poll while task is running
        # info is task_result.info (dict)
        if 'percent' in info:
            self.add_command('set_css', selector='#progress', prop='width', val=f'{info["percent"]}%')
```

| Attribute | Default | Description |
|-----------|---------|-------------|
| `tasks` | `{}` | Dict mapping task names to Celery task classes |
| `refresh_ms` | `600` | Polling interval in milliseconds |

Override methods:
- `task_state_success(task_result, task_name, **kwargs)` — task completed
- `task_state_failure(task_result, task_name, **kwargs)` — task failed
- `task_state_revoked(task_result, task_name, **kwargs)` — task was revoked
- `task_progress(info)` — called on each poll while pending/running

---

## WebSockets

Push commands to the browser in real time using Django Channels.

### Consumer

```python
from ajax_helpers.websockets.consumers import ConsumerHelper

class NotificationConsumer(ConsumerHelper):

    def connect_commands(self):
        # Sent to client on connection
        self.add_command('message', text='Connected')

    def receive(self, text_data=None, bytes_data=None):
        # Handle messages from the client
        pass
```

### Routing

```python
# routing.py
from django.urls import path
from ajax_helpers.websockets.routing import websocket_urlpatterns

# Or define your own:
websocket_urlpatterns = [
    path('ws/notifications/<str:slug>/', NotificationConsumer.as_asgi()),
]
```

### View Mixin

Send WebSocket commands from a Django view:

```python
from ajax_helpers.websockets.mixin import WebsocketHelpers

class MyView(WebsocketHelpers, AjaxHelpers, TemplateView):
    template_name = 'my_template.html'

    def get_page_commands(self):
        self.add_channel('notifications')
        return super().get_page_commands()

    def button_notify(self, **kwargs):
        self.send_ws_commands('notifications', 'html',
                              selector='#status', html='<b>Updated!</b>')
        return self.command_response('null')
```

### Celery Task

Send WebSocket commands from a background task:

```python
from ajax_helpers.websockets.tasks import TaskHelper

class NotifyTask(TaskHelper):
    def run(self, channel_name, message):
        self.send_ws_commands(channel_name, 'message', text=message)
```

---

## JavaScript API

The `ajax_helpers` object is available globally for direct use in templates and scripts.

### `ajax_helpers.post_json(data)`

Send a JSON POST request to the current page (or a specified URL).

```javascript
// Simple button post
ajax_helpers.post_json({data: {button: 'save', pk: 42}})

// Post to a specific URL
ajax_helpers.post_json({url: '/api/action/', data: {action: 'run'}})

// With blob response (for file downloads)
ajax_helpers.post_json({data: {button: 'export'}, response_type: 'blob'})

// Custom success handler
ajax_helpers.post_json({data: {button: 'check'}, success: function(data) { console.log(data) }})

// Told when it fails
ajax_helpers.post_json({
    data: {button: 'save', pk: 42},
    error: function(response, reason) { /* see below */ },
})

// Shows nothing if it fails
ajax_helpers.post_json({data: {button: 'preview'}, quiet: true})
```

`error(response, reason)` is called once whenever the response is not handled to the end, after the busy
flag and the wait cursor are cleared:

| `reason` | `response` | When |
|----------|------------|------|
| `'status'` | the response | The server answered with an error status |
| `'body'` | the response | The server answered, but the body could not be parsed, or the connection dropped while it was read |
| `'timeout'` | `null` | The timeout ran out, before or while the body was read |
| `'network'` | `null` | No answer: offline, refused, or the connection dropped |
| `'commands'` | the response | The response was read, but one of its commands threw (see below) |

None of these prove the server did nothing: a timeout or a dropped connection can come after it has
saved. Send the request again only if the handler is safe to repeat. If a `success` you pass throws, the
exception is logged to the console and `error` is not called; so is an exception thrown by `error`.

Without `error` the user is told, unless `quiet: true` is passed: see
[`ajax_helpers.request_failed`](#ajax_helpersrequest_failedresponse-reason-request).

`'commands'` is reported wherever the response's commands are run for you: `post_data`, `send_form`,
`get_content`, and `post_json` without a `success`. The exception is logged as well. The commands before
the one that threw have run and the ones after it have not, so the page may be part-updated: the server
has answered, and has probably done what was asked. A command that `process_commands` holds back while
the page is busy runs later, outside the request, and a throw there is only logged.

The response is a fetch `Response` from `post_json` and `get_content`, and the `XMLHttpRequest`
from `post_data` and `send_form`. Only `.status` reads the same on both.

### `ajax_helpers.request_failed(response, reason, request)`

Called when a request made by `post_json`, `get_content`, `post_data` or `send_form` fails, its caller
passed no `error` and did not ask to be quiet, after the busy flag and the wait cursor are cleared.
`response` and `reason` are as for `error` above; `request` is `{method, url}`, the method in lower case.

The default shows a notice in the top right corner saying which failure it was, in the library's own
toast (`.ah-toast`, with the `.toast-danger` body), and logs a line to the console. An error status is
named only in the console line, as the number means nothing to the user:

| `reason` | A post | A get |
|----------|--------|-------|
| `'status'`, 413 | This is too large to send. | the same |
| `'status'`, any other 4xx | This could not be done. | Something went wrong. Please try again. |
| `'status'`, 5xx | Something went wrong, so this may or may not have been done. Refresh the page to see where it stands. | Something went wrong. Please try again. |
| `'timeout'` | No answer came in time, so this may or may not have been done. Refresh the page to see where it stands. | No answer came in time. Please try again. |
| `'network'` | The connection was lost, so this may or may not have been done. Refresh the page to see where it stands. | The server could not be reached. Check your connection and try again. |
| `'body'`, `'commands'` | This was sent, but its answer could not be shown. Refresh the page to see where it stands. | The answer could not be shown. Please try again. |

A post is never offered as safe to send again once it may have reached the server: a 5xx (a proxy's 502
or 504 often comes while the server is still saving), a timeout or a lost connection can all come after
it has been done. A 4xx is the server refusing it, which sending it again would not change. A notice
stays until it is closed. One already showing is not shown twice, so a request repeated while the server
is down keeps one notice up, and at most three are shown at once. The page's own stylesheet styles it;
on a page without `ajax_helpers.css` it gives itself a plain box.

Nothing is shown for a request that fails because the page is being left. Once the page is hidden
(`pagehide`) nothing is shown until it is shown again. A browser may stop the page's requests as soon as
the leave starts, so a failure in the three seconds after `beforeunload` is held, and shown only if the
page is still there by then: a download link fires `beforeunload` too, and so does a page that asks
before it is left when the user stays.

Not every request is worth a notice: one that only reads (a preview, a search as you type) or one made
in the background. Those pass `quiet: true` (to `post_json`, or in `post_data`'s and `send_form`'s
`options`), or an `error` of their own, which can do nothing. A tooltip's request is quiet, and so are
the posts a [`timer`](#timer)'s commands make (as its section says) and those of
[`{% ajax_timer %}`](#-ajax_timer-).

```javascript
ajax_helpers.post_json({data: {button: 'preview'}, quiet: true})
// get_content takes no options: its third argument is its error. The second is still store.
ajax_helpers.get_content(url, true, function () {})
```

Replace `request_failed` to word the notice your own way, or with a function that does nothing to show
none on the page:

```javascript
ajax_helpers.request_failed = function (response, reason, request) {
    my_page.show_error('Request failed: ' + reason);
};
```

### `ajax_helpers.send_form(form_id, extra_data, timeout, options)`

Submit a form as `FormData` via AJAX POST. `timeout` and `options` are passed to `post_data`.

```javascript
ajax_helpers.send_form('my-form', {extra_field: 'value'})
```

### `ajax_helpers.post_data(url, data, timeout, options)`

POST `FormData` to a URL with optional progress tracking.

```javascript
ajax_helpers.post_data('/upload/', formData, 0, {
    progress: {selector: '#progress-bar'},
    error: function(xhr, reason) { /* as for post_json */ },
})
```

`options` also takes `quiet: true`, as `post_json` does.

### `ajax_helpers.get_content(url, store, error)`

Load a page via AJAX and push to browser history (SPA-style navigation). `store` (default `true`)
pushes the URL to the history. `error` is called as for `post_json`.

```javascript
ajax_helpers.get_content('/dashboard/')
```

### `ajax_helpers.process_commands(commands)`

Execute an array of command objects. Commands are queued if `ajax_busy` is true.

A queued response looks at the flag again every 100ms. A page can change that by setting
`window.ajax_helpers_busy_poll_ms`, which is read each time. Browser tests are the usual reason:
they act faster than a person, and in the gap between the flag clearing and the queued commands
running they can start something new, such as opening another modal, that the commands then run
against. Setting it before the page's scripts run (Playwright's `page.add_init_script`, for
example) narrows that gap for the test without changing it for anyone else.

```javascript
window.ajax_helpers_busy_poll_ms = 1;
```

```javascript
ajax_helpers.process_commands([
    {function: 'html', selector: '#msg', html: 'Hello'},
    {function: 'focus', selector: '#input'}
])
```

### `ajax_helpers.tooltip(selector, function_name, placement, template)`

Initialise lazy-loaded tooltips that fetch content from the server on hover.

```javascript
ajax_helpers.tooltip('.info-icon', 'details', 'bottom')
```

The popup is drawn from `template`, which defaults to the client's own markup:
`<div class="ah-tooltip"><div class="ah-arrow"></div><div class="ah-tooltip-inner"></div></div>`.
The fetched html goes into `.ah-tooltip-inner`. A template written for the 0.0.x client, in
Bootstrap's classes (`.tooltip > .arrow + .tooltip-inner`), still works: the content goes into
`.tooltip-inner` and the root is given `show` and `bs-tooltip-<placement>` so Bootstrap's own
stylesheet draws it. With neither inner element the html fills the root.

### `ajax_helpers.set_ajax_busy(status, pointer_wait)`

Control the busy flag and optional wait cursor.

```javascript
ajax_helpers.set_ajax_busy(true, true)   // busy + wait cursor
ajax_helpers.set_ajax_busy(false, true)  // not busy, remove wait cursor
```

### `ajax_helpers.upload_file(selector, upload_params)`

Initiate a file upload from a file input.

```javascript
ajax_helpers.upload_file('#file-input', {category: 'documents'})
```

### `ajax_helpers.file_info(selector)`

Get file metadata from a file input.

```javascript
var files = ajax_helpers.file_info('#file-input')
// [{name: 'doc.pdf', size: 12345}, ...]
```

### `ajax_helpers.drag_drop(container_id, upload_params)`

Enable drag-and-drop file uploads on a container element.

```javascript
ajax_helpers.drag_drop('#drop-zone', {category: 'images'})
```

### `ajax_helpers.command_functions`

The command function registry. Add custom commands:

```javascript
ajax_helpers.command_functions.my_command = function(command) {
    console.log('Custom command:', command.data);
};
```

Then from Python:

```python
self.add_command('my_command', data='hello')
```

---

## CSS Classes

| Class | Description |
|-------|-------------|
| `html.wait` | Wait cursor on the entire page (set via `set_ajax_busy`) |
| `.drag_highlight` | Light blue background applied during drag-over |
| `.upload-dropzone` | Styled drag-and-drop zone |
| `.toast-danger`, `.toast-primary`, etc. | Bootstrap toast colour variants |
| `#ah-notices`, `.ah-request-failed` | The container of the notices `request_failed` shows, and each notice |

---

## Credits

ajax-advanced-helpers was created by [Ian Jones](https://github.com/jonesim) as
[django-ajax-helpers](https://github.com/jonesim/ajax-helpers). The design and most of the code are his;
this fork carries it forward.

---

## License

MIT, copyright (c) 2021 Ian Jones. See [LICENSE](LICENSE).
