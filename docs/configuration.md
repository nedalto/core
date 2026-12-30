# Configuration

The hub takes its deployment from environment variables and its behavior from a JSON configuration file.

## Environment variables

A value is trimmed, and a variable that is empty or only whitespace counts as unset.
Resolving them creates no directory and reads no file.

| Variable               | Default              | Meaning                                                |
| ---------------------- | -------------------- | ------------------------------------------------------ |
| `NEDALTO_AUTH_TOKEN`   | none, it is required | Secret that clients present to the hub.                |
| `NEDALTO_CONFIG_PATH`  | `~/.nedalto`         | Directory the configuration file is read from.         |
| `NEDALTO_STORAGE_PATH` | `~/.nedalto/storage` | Directory where the hub persists its state.            |
| `NEDALTO_LOG_PATH`     | `~/.nedalto/log`     | Directory where the log files are written and rotated. |

The hub creates the storage and log directories when it starts, if they do not exist.
Under the storage path it keeps `hub.db`, its database, `matter/`, the state of the Matter controller, and `hub.lock`, which lets a single hub at a time use the directory.
A second hub with the same storage path exits with an error.
`hub.lock` stays when the hub ends, also after a power cut, and does not keep it from starting again; do not delete it while the hub runs, because a second one could then start.
The storage directory it creates can be opened only by the user that runs the hub, because the Matter storage keeps the private keys of the hub's fabric; restrict one you create yourself the same way, with `chmod 700`.
Under the log path it writes `hub.log`, its own log, and `matter/hub.log`, the log of the Matter SDK.
Rotated files are named `YYYYMMDD-HHmm-N-hub.log`, with `N` counting from 1, and `hub.log.txt` lists them so that the oldest are deleted past `maxFiles`; a rotated file missing from that list is never deleted.

Back up and restore the `NEDALTO_STORAGE_PATH` directory as a whole.
A device that is in `hub.db` and not in `matter/`, as after restoring one without the other, stays `disconnected`, and the hub warns of it in its log as it starts: restore the whole directory from one backup.
Without a backup, reset the device to its factory settings, which takes it out of its other controllers too, and commission it again: it comes as a new node, without the names and rooms of the old one, which a client can remove.
If the whole of `matter/` was lost, a commissioning window that another of its controllers opens is enough, without the reset.
The hub does not start when its database has a newer schema than it knows, as after going back to an earlier version of the hub: update the hub again, or restore the whole directory from a backup made before the update.

The token has no default and none is generated.
It must be at least 8 characters long.
It may contain only ASCII letters, digits, the characters `-_.~!#$%&'*+^|` and the backtick.
Generate it at random, for instance with `node -p "crypto.randomBytes(16).toString('hex')"`, since a short or common one can be guessed.

## Configuration file

The file is `hub.json` in `NEDALTO_CONFIG_PATH`.
A JSON object.
A missing file is the same as `{}`, which gives the default of every field below.
A file that cannot be read, that is not valid JSON, or that is JSON but not an object (an array, `null` or a primitive), is rejected.
The error names the file and, for contents the schema rejects, lists the fields and why.

Every section must be an object, and rejects a key it does not know; the error lists the keys the section takes.
A field left out takes its default, whatever the other fields of its section say.
A section left out takes the defaults of all its fields.

The token is not part of the file.

### `server`

| Field  | Default | Constraints                                    |
| ------ | ------- | ---------------------------------------------- |
| `host` | none    | A non-empty string: an address or a host name. |
| `port` | `8080`  | An integer from 1024 to 65535.                 |

The address and the port the WebSocket server listens on.
Leave `host` out to listen on every address: on `::` where the system has IPv6, which most systems also open to IPv4, and on `0.0.0.0` otherwise.
The server speaks plain WebSocket (`ws://`), so the token crosses the network in clear.
Do not expose the hub to the internet, even behind TLS; to reach it from outside, use a VPN into the network it runs on.

### `logger`

| Field            | Default  | Constraints                                                                 |
| ---------------- | -------- | --------------------------------------------------------------------------- |
| `level`          | `"info"` | One of `"debug"`, `"info"`, `"notice"`, `"warn"`, `"error"`.                |
| `maxFileSize`    | `"10M"`  | A positive integer followed by `B`, `K`, `M` or `G`, in capitals: `"512K"`. |
| `maxFiles`       | `5`      | An integer of at least 1.                                                   |
| `matterPayloads` | `false`  | A boolean.                                                                  |

`level` is the minimum severity written.
Of the requests that fail, the log has at `error` the unexpected ones, at `warn` those that the hub could not classify, and at `info` the others that the SDK or a device failed, unless their response says all there is ([ADR 0006](decisions/0006-error-model.md)).
`maxFileSize` is the size at which the current log file rotates, and `K`, `M` and `G` are powers of 1024.
`maxFiles` is how many rotated files are kept besides the current one.

`matterPayloads` adds to the log of the Matter SDK, when `level` is `"debug"`, the decrypted bytes of every message that the hub sends or receives, to diagnose a device.
Those bytes hold what the redaction of secrets cannot reach: the identity protection key of the fabric at each commissioning, and what a client sends that Matter marks as secret, such as the PIN of a lock.
They also go, at any level, into the text of an error about an unexpected message, which can reach `hub.log` as the cause of a request that fails.
Turn it on only while you need those bytes.

### `matter`

| Field              | Default | Constraints         |
| ------------------ | ------- | ------------------- |
| `networkInterface` | none    | A non-empty string. |

The name of the network interface to use, for example `"eth0"`.
Leave it out to use every interface.

## Stopping the hub

`SIGINT` and `SIGTERM` stop the hub: it stops its components, closes the log files and exits with code 0.
Clients have 2 seconds to close their connections; one that does not answer, such as a phone that went to sleep, is disconnected.
A second signal while it stops is ignored; `Ctrl+\` ends at once a stop that hangs.
A signal that arrives while the hub is still starting stops it as soon as it has started.
While Node is still loading the hub, before it opens anything, a signal ends it at once instead.

The hub exits with code 1 if the environment or the configuration file is invalid, or if it cannot start.
The error is written to stderr, and to `hub.log` when the log file was already open.
