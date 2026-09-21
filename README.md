# Nexora Authorization Research Environment

Nexora is a local SaaS-style authorization training target. It looks and behaves like a small collaboration platform with organizations, teams, projects, tasks, documents, files, customers, invoices, reports, integrations, API keys, webhooks, invitations, support tickets, and security settings.

Each training session seeds realistic data and activates exactly one authorization weakness. The UI does not identify the weakness, endpoint, parameter, account pair, or methodology. The intended workflow is to map the application, compare accounts and roles, inspect requests, test object and tenant boundaries, verify side effects, and submit a finding after impact is demonstrated.

## Requirements

- Node.js 20 or newer
- No npm dependencies are required

## Install

```bash
npm install
```

`npm install` only creates local npm metadata because the app uses Node built-ins.

## Start

```bash
npm start
```

Open `http://127.0.0.1:4173`.

## Accounts

Use the account selector on the login page. Accounts are intentionally available for differential authorization testing across roles and tenants:

- Alpha workspace: Alice, Bob, Charlie, David, Eve
- Beta workspace: Frank, Grace, Henry

The selector shows normal account and role context, but it does not reveal which account is relevant to the active issue.

## Reset Or Seed

Create the first database if none exists:

```bash
npm run seed
```

Reset to a new randomized challenge:

```bash
npm run reset
```

Optional local controls for repeatable development and testing:

```bash
npm run reset -- --difficulty=4
npm run reset -- --class=B1
npm run reset -- --route=legacy.project.configuration
npm run reset -- --seed=demo-session
```

The default database is `data/session.json`. Test runs use an isolated temporary database path.

## Solution Review

After finding an issue, submit a report in the Research Review page with the vulnerability type, affected endpoint, accounts, modified parameter, authorization expectation, unauthorized action, and evidence. A correct report unlocks the explanation, root cause, impact, recommended server-side design, pattern variations, and methodology review.

## API Surfaces

Nexora intentionally includes multiple API styles and product surfaces:

- REST versions under `/api/v1`, `/api/v2`, and `/api/v3`
- GraphQL at `/graphql`
- Mobile, legacy, integration, shared-link, and developer API routes
- Pagination, filters, nested object relationships, side effects, and request history

## Tests

```bash
npm test
```

The automated tests verify representative normal authorization behavior, prove only the selected weakness is active in a forced session, exploit every scenario route through HTTP requests, confirm reset randomization changes the challenge, and check that hidden scenario state is not returned by public/frontend APIs.
