# Single-user HumanLayer

Run the web app and sync proxy behind one private HTTPS origin. One local account owns all configured organizations. A user who knows the password can switch between them and run commands on paired machines. Use separate deployments for different users or trust boundaries.

## Connect a Mac

For a daemon that starts at login and stays paired across restarts, see [Run the Mac service](MAC.md). Manage persistent devices at `/pair`.

### Temporary connection

Install Bun and Git. From the repository root, use the URL of your server.

```sh
bun install --frozen-lockfile --ignore-scripts --filter '@humanlayer/riptide-daemon'
bun --no-env-file docker/single-user/connect.ts https://example.org
```

Sign in to the page that opens. Choose the organization that should use this Mac and enter the code printed in your terminal. Only enter a code you generated yourself.

The daemon runs as your Mac user and can access that user's files and tools. Leave the terminal open. Press Ctrl+C to stop. Sign out of the approving browser to revoke the connection. Run the command again after a server restart or when the 12-hour sign-in expires. Changing the organization in another tab leaves running daemons in their original organizations.

## Server

Build from the repository root with `docker build -f docker/single-user/Dockerfile -t humanlayer-local .`. The image uses the `server` target by default. The `daemon` target provides a separate unattended host.

Run one server instance on port 8080 behind a reverse proxy that preserves the Host header. Restrict ingress to trusted clients. Keep the backends private. Use the versions in `docker-compose.yaml` for PostgreSQL with logical replication, Electric, Valkey or Redis, and Durable Streams. Mount persistent storage for the backends and the server's artifact directory. The server applies database migrations on startup.

| Environment | Value |
| --- | --- |
| `APP_ORIGIN`, `CLOUD_ORIGIN`, `RIPTIDE_API_ORIGIN` | Same HTTPS origin without a trailing slash |
| `OWNER_USERNAME`, `OWNER_FIRST_NAME`, `OWNER_LAST_NAME`, `OWNER_EMAIL` | Local login and profile |
| `OWNER_PASSWORD_HASH` | Argon2id hash of the login password |
| `LOCAL_ORGANIZATION_ID` | Stable UUID for Personal |
| `EXTRA_ORGANIZATIONS` | Optional JSON array, for example `[{"id":"org_work","name":"Work","databaseId":"00000000-0000-4000-8000-000000000001"}]` |
| `DATABASE_URL`, `READ_REPLICA_DATABASE_URL`, `KV_URL` | Database URLs and Redis-compatible URL |
| `ELECTRIC_SHAPE_URL`, `ELECTRIC_SECRET`, `DURABLE_STREAMS_ORIGIN` | Electric `/v1/shape` URL and secret, and the streams origin |
| `ARTIFACT_DIRECTORY`, `ARTIFACT_SIGNING_KEY` | Writable persistent path and a random signing secret of at least 32 bytes |
| `DAEMON_ORIGIN`, `DAEMON_PUBLIC_KEYS` | Optional internal API origin and JSON object keyed by unattended host UUID. Each entry has a PEM `key` and an `organizationId` such as `org_selfhosted`. |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Optional OTLP HTTP collector base URL |

Keep the hash, signing secret, and database credentials in your runtime secret store. Rotate the password by replacing the hash and restarting the instance. Browser sessions and interactive pairing approvals live in memory. WorkOS, billing, email invitations, and server-side AI title generation are disabled. The title defaults to the first line of the prompt.

Run `bun --no-env-file test docker/single-user/session.test.ts` to check login, pairing, logout, and artifact permissions.

## GitHub projects in Personal

Register a read-only GitHub App with webhooks off. Set the setup URL to `/integrations/github/callback` on your HTTPS origin. Grant repository metadata read access for the picker. Contents, issues, pull requests, checks and commit statuses can also use read access.

Set `SINGLE_USER_GITHUB_ACCOUNT_IDS` to the comma-separated numeric IDs of the GitHub users and organizations you trust. Set `GITHUB_APP_ID`, `GITHUB_APP_CLIENT_ID` and `GITHUB_APP_SLUG`. Store `GITHUB_APP_PRIVATE_KEY` as a PKCS#8 PEM in your secret store. The GitHub service also requires `GITHUB_APP_WEBHOOK_SECRET` even when webhooks are off. Use a random secret.

Open `/github`, install the app on each account and click **Sync installations**. Repeat the sync after changing repository access. The server checks installations directly with GitHub, so the return link alone cannot connect a repository. Extra organizations keep manual Git URL entry. Cloning private repositories still requires Git credentials on the daemon host.
