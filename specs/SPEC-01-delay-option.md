# Spec: `--delay` CLI option

Spec ID: SPEC-01
Status: implemented
Supersedes: none

## Problem and user

Front-end developers use JSON Server as a mock backend. It answers almost instantly on localhost, so loading states, spinners, timeouts and race conditions are hard to see.

v0.x had `--delay` / `-d`, "Add delay to responses (ms)" (added in v0.7.23, still present in v0.17.4). The v1 rewrite (`ef141aa`, 2024-01-02) removed it without a stated reason. The README now sends users to browser DevTools throttling, which does not help clients outside a browser, such as mobile apps, scripts and automated tests.

"Bring back" is read as: v0.17.4 behaviour, except that invalid values are rejected at startup. v0 did not validate them.

## Goals / Non-goals

Goals:

- One fixed delay, set at startup, applied to every resource API response.
- The same option names, unit and delayed/not delayed split as v0.17.4.
- Invalid values fail at startup instead of being silently ignored.
- The startup output shows the active delay.

Non-goals:

- The v0 `_delay` query parameter.
- Random delay (jitter), or a delay per route or per method.
- Changing the delay while the server is running.
- Setting the delay through an environment variable or a config file.
- Bandwidth throttling.
- Changing how `--port`, `--host` or other existing options are validated.

## User stories

- US-1: As a front-end developer, I want to start the server with a fixed response delay, so that I can see how my client behaves on a slow backend. → AC-1, AC-3, AC-4, AC-5, AC-6
- US-2: As a user upgrading from v0, I want the option to have the same names and be documented, so that my existing commands work again. → AC-2, AC-9, AC-10
- US-3: As a developer who mistyped the value, I want a clear error at startup, so that I do not test against a server with the wrong delay. → AC-7, AC-8
- US-4: As a developer who starts the server from a script, I want to see the active delay at startup, so that I do not mistake a forgotten `--delay` for a slow server. → AC-11

## Acceptance criteria (EARS)

Terms used below:

- **Resource API request**: any request that is not answered by a static file, the home page, a CORS preflight reply or a body-parsing error. It includes requests that end in 400 or 404.
- **Valid delay**: a whole number of milliseconds from 0 to 2147483647 (the longest wait the Node.js timer supports).

Criteria:

- AC-1: WHEN a resource API request arrives at a server started with `--delay <ms>`, the system shall send the HTTP response no earlier than `<ms>` milliseconds after receiving the request. (observable: integration test — time GET, POST, PUT, PATCH, DELETE and a 404 against a delayed server)
- AC-2: WHERE the delay is given as `-d <ms>`, the system shall delay HTTP responses exactly as `--delay <ms>` does. (observable: CLI test — start with `-d` and time a GET)
- AC-3: WHILE the delay is 0 or not set, the system shall send HTTP responses without any added wait. (observable: integration test — with no option and with `--delay 0`, a GET finishes well before the delay used in the AC-1 test)
- AC-4: IF a request is answered by a static file, the home page, a CORS preflight reply or a body-parsing error, THEN the system shall send that HTTP response without the configured delay. (observable: integration test — time each of the four cases against a delayed server)
- AC-5: WHILE a delay is set, the system shall return the same HTTP status and body for a resource API request as it does without a delay. (observable: integration test — run the existing API request cases against a delayed server)
- AC-6: WHEN a resource API request arrives at a server with a delay, the system shall wait before it reads or changes data, so that a write appears in the database file only after the delay. (observable: integration test — during the wait of a POST the data is unchanged; after the response it contains the new item)
- AC-7: IF the delay value is missing, empty, not a number, fractional, negative or above 2147483647, THEN the system shall print to the terminal one error message that names `--delay` and the accepted range, without a stack trace. (observable: CLI test — check the output for each invalid value)
- AC-8: IF the delay value is invalid, THEN the system shall exit with code 1 before it accepts connections. (observable: CLI test — check the exit code and that the port is not open)
- AC-9: WHEN the user runs `json-server --help`, the system shall list `-d, --delay <ms>` with its purpose, unit and default in the command output. (observable: CLI test — check the help output)
- AC-10: The system shall describe `--delay` in the README as an available option, in place of the migration note that calls it removed. (observable: automated text check — the README contains `--delay` and no longer contains "removed `--delay`")
- AC-11: WHEN the server starts with a delay above 0, the system shall show the delay in milliseconds in the startup output in the terminal. (observable: CLI test — start with `--delay 1000` and check that the startup output shows the delay as 1000 ms)

### Traceability

| AC | Story | Edge cases | NFR |
|---|---|---|---|
| AC-1 | US-1 | EC-4, EC-5 | NFR-1 |
| AC-2 | US-2 | — | — |
| AC-3 | US-1 | EC-1 | — |
| AC-4 | US-1 | EC-5 | — |
| AC-5 | US-1 | EC-6 | — |
| AC-6 | US-1 | EC-6, EC-7 | — |
| AC-7 | US-3 | EC-2, EC-3 | — |
| AC-8 | US-3 | EC-2, EC-3 | — |
| AC-9 | US-2 | — | — |
| AC-10 | US-2 | — | — |
| AC-11 | US-4 | — | — |

## Edge cases

- EC-1: `--delay 0` is valid and adds no wait, as in v0. → AC-3
- EC-2: `--delay` without a value, `--delay=`, `--delay abc`, `--delay 100ms`, `--delay -5`, `--delay=-5` and `--delay 2147483648` are all rejected. An empty value must not count as 0. Today an existing option in the same form (`--port` without a value, `--port -5`) ends in a stack trace; `--delay` must show the clear message instead. → AC-7, AC-8
- EC-3: A fractional value such as `--delay 1.5` is rejected as invalid, not rounded. v0 did not reject it. → AC-7, AC-8
- EC-4: Several requests arrive at once. Each waits its own delay; they do not queue behind each other. → AC-1, NFR-1
- EC-5: A missing static file, such as `/favicon.ico`, falls through to the resource API and gets a delayed 404. An existing static file is not delayed. → AC-1, AC-4
- EC-6: The client disconnects during the wait. The request is still processed, so a write is still saved, just as a disconnect does not cancel a write today. → AC-5, AC-6
- EC-7: The database file is edited during the wait. The response uses the data as it is after the wait. → AC-6

## Non-functional requirements

- NFR-1: 10 parallel GET requests to a server started with `--delay 1000` all finish in < 2000 ms on localhost. (observable: integration test — time from sending the first request to receiving the last response)

## Inputs and provenance

- Delay value: typed by the user on the command line and read once at startup. It stays inside the single `json-server` package; no data crosses a package boundary.
- Behaviour baseline: v0.17.4 in this repository's git history (option definition, order of request handling and CLI test).

## Untrusted inputs

- The delay value comes from the person who starts the server. It is checked at startup (AC-7, AC-8), then used as a wait time and shown in the terminal (startup output or error message). HTTP clients cannot set or change it.

## Open questions

None.
