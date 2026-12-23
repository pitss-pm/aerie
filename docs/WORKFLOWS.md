# Workflows

The **Workflows** page joins a trigger to actions: add nodes, drag from one
node's right dot to the next, choose each node's settings and **Save**.
**Test now** runs the actions at once.

| Node | What |
|---|---|
| When an event starts | a person, car, dog, motion, sound... on one camera or any |
| When a person is matched | a named person, or anyone known, is matched to a face |
| Speak through a camera | says a sentence; `{name}`, `{camera}` and `{label}` are filled in |
| Move a camera | pans or tilts for up to 5 seconds (needs ONVIF) |
| Call a webhook | POSTs `{"workflow": ..., "trigger": {...}}` to an http(s) URL; redirects are not followed |
| Wait | up to 60 seconds before what follows |

A workflow fires once per event (and person), then rests for its cooldown, 30
seconds by default. Actions after a failed one are skipped. Workflows are kept
in `aerie.db` beside the settings file, on the node where they were made, and
react to that node's cameras. Reading or changing them needs `api.token`.
