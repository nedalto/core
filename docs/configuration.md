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

Back up and restore the `NEDALTO_STORAGE_PATH` directory as a whole.
The hub names devices after the ids that the Matter storage in it gave them, so a part restored from another moment can name the wrong devices.
The hub does not start when its database holds devices and its Matter storage none, as after restoring one without the other: restore the whole directory from one backup.

The token has no default and none is generated.
It must be at least 8 characters long.
It may contain only ASCII letters, digits, the characters `-_.~!#$%&'*+^|` and the backtick.
Generate it at random, for instance with `node -p "crypto.randomBytes(16).toString('hex')"`, since a short or common one can be guessed.

## Configuration file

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

| Field         | Default  | Constraints                                                                 |
| ------------- | -------- | --------------------------------------------------------------------------- |
| `level`       | `"info"` | One of `"debug"`, `"info"`, `"notice"`, `"warn"`, `"error"`.                |
| `maxFileSize` | `"10M"`  | A positive integer followed by `B`, `K`, `M` or `G`, in capitals: `"512K"`. |
| `maxFiles`    | `5`      | An integer of at least 1.                                                   |

`level` is the minimum severity written.
Of the requests that fail, the log has at `error` the unexpected ones, at `warn` those that the hub could not classify, and at `info` the others that the SDK or a device failed, unless their response says all there is ([ADR 0006](decisions/0006-error-model.md)).
`maxFileSize` is the size at which the current log file rotates, and `K`, `M` and `G` are powers of 1024.
`maxFiles` is how many rotated files are kept besides the current one.

### `matter`

| Field              | Default | Constraints         |
| ------------------ | ------- | ------------------- |
| `networkInterface` | none    | A non-empty string. |

The name of the network interface to use, for example `"eth0"`.
Leave it out to use every interface.
