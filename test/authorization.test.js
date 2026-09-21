import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "nexora-authz-test-"));
process.env.NEXORA_DATA_DIR = tempDir;

let createHandler;
let handler;
let loadDb;
let resetDb;

before(async () => {
  ({ createHandler } = await import("../src/app.js"));
  ({ loadDb, resetDb } = await import("../src/db.js"));
  handler = createHandler();
});

after(async () => {
  fs.rmSync(tempDir, { recursive: true, force: true });
});

const routeKeys = [
  "documents.read",
  "tasks.modify",
  "files.delete",
  "support.read",
  "org.settings.update",
  "webhooks.create",
  "integrations.update",
  "customers.list",
  "invoices.read",
  "mobile.report.summary",
  "legacy.project.configuration",
  "projects.read.stale-team",
  "reports.export",
  "email.change.verify",
  "api.projects.update",
  "shared.document.read"
];

test("normal authorization is enforced outside the selected weakness", async () => {
  resetChallenge("documents.read");

  const anonymousDashboard = await request("/api/v1/dashboard");
  assert.equal(anonymousDashboard.status, 401);

  const david = await clientFor("david");
  const bob = await clientFor("bob");
  const grace = await clientFor("grace");

  const alphaOrg = orgByIndex(0);
  const betaOrg = orgByIndex(1);
  const eveTicket = loadDb().supportTickets.find((ticket) => ticket.requesterId === user("eve").id);
  const alphaIntegration = loadDb().integrations.find((item) => item.orgId === alphaOrg.id);
  const betaReport = loadDb().reports.find((report) => report.orgId === betaOrg.id && report.requiredPlan === "Business");
  const davidApiKey = loadDb().apiKeys.find((key) => key.ownerId === user("david").id && key.scopes.includes("read:projects"));
  const davidProject = loadDb().projects.find((project) => project.ownerId === user("david").id && project.orgId === alphaOrg.id);
  const shared = loadDb().sharedLinks.find((link) => link.objectType === "document" && link.orgId === alphaOrg.id);
  const siblingDocument = loadDb().documents.find(
    (document) => document.projectId === shared.projectId && document.id !== shared.objectId
  );

  assert.equal((await david.request(`/api/v2/billing/invoices?organizationId=${alphaOrg.id}`)).status, 403);
  assert.equal((await david.request(`/api/v2/customers?organizationId=${betaOrg.id}`)).status, 403);
  assert.equal((await david.request(`/api/v1/support/tickets/${eveTicket.id}`)).status, 403);
  assert.equal((await david.request(`/api/v1/integrations/${alphaIntegration.id}`, { method: "PATCH", body: { enabled: false } })).status, 403);
  assert.equal((await request(`/api/mobile/v1/reports/${betaReport.id}/summary`)).status, 401);
  assert.equal(
    (await request(`/api/share/documents/${shared.token}?documentId=${siblingDocument.id}`)).status,
    403
  );
  assert.equal(
    (
      await request(`/api/v3/projects/${davidProject.id}`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${davidApiKey.token}` },
        body: { name: "Unauthorized API write" }
      })
    ).status,
    403
  );

  const bobInvoices = await bob.request(`/api/v2/billing/invoices?organizationId=${alphaOrg.id}`);
  assert.equal(bobInvoices.status, 200);
  assert.ok(bobInvoices.data.data.length > 0);

  const betaReports = await grace.request(`/api/v1/reports?organizationId=${betaOrg.id}`);
  assert.equal(betaReports.status, 200);
  assert.ok(betaReports.data.data.some((report) => report.id === betaReport.id));
});

test("only the selected authorization weakness is active in a forced session", async () => {
  resetChallenge("documents.read");
  const scenario = activeScenario();
  const david = await clientFor("david");
  const grace = await clientFor("grace");
  const alphaOrg = orgByIndex(0);
  const betaOrg = orgByIndex(1);
  const eveTicket = loadDb().supportTickets.find((ticket) => ticket.requesterId === user("eve").id);
  const betaReport = loadDb().reports.find((report) => report.orgId === betaOrg.id && report.requiredPlan === "Business");
  const davidApiKey = loadDb().apiKeys.find((key) => key.ownerId === user("david").id && key.scopes.includes("read:projects"));
  const davidProject = loadDb().projects.find((project) => project.ownerId === user("david").id && project.orgId === alphaOrg.id);
  const shared = loadDb().sharedLinks.find((link) => link.objectType === "document" && link.orgId === alphaOrg.id);
  const siblingDocument = loadDb().documents.find(
    (document) => document.projectId === shared.projectId && document.id !== shared.objectId
  );

  const probes = [
    await david.request(`/api/v2/documents/${scenario.objectId}`),
    await david.request(`/api/v1/support/tickets/${eveTicket.id}`),
    await david.request(`/api/v1/organizations/${alphaOrg.id}/settings`, {
      method: "PATCH",
      body: { settings: { sessionTimeoutMinutes: 30 } }
    }),
    await david.request(`/api/v2/customers?organizationId=${betaOrg.id}`),
    await request(`/api/mobile/v1/reports/${betaReport.id}/summary`),
    await request(`/api/share/documents/${shared.token}?documentId=${siblingDocument.id}`),
    await grace.request(`/api/v1/reports/${betaReport.id}/export`, { method: "POST", body: { format: "xlsx" } }),
    await request(`/api/v3/projects/${davidProject.id}`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${davidApiKey.token}` },
      body: { name: "Unauthorized API write" }
    })
  ];

  const successful = probes.filter((probe) => probe.status < 400);
  assert.equal(successful.length, 1);
  assert.equal(probes[0].status, 200);
});

test("every scenario route is exploitable when selected", async (t) => {
  for (const routeKey of routeKeys) {
    await t.test(routeKey, async () => {
      resetChallenge(routeKey);
      await exploitSelectedScenario();
      assert.ok(
        loadDb().training.observations.some((item) => item.routeKey === routeKey),
        `${routeKey} should record an impact observation`
      );
    });
  }
});

test("reset creates a different challenge context", () => {
  const first = resetDb({ seed: "reset-a", difficulty: 4 });
  const second = resetDb({ seed: "reset-b", difficulty: 4 });

  assert.notEqual(first.training.sessionId, second.training.sessionId);
  assert.notEqual(first.training.activeScenario.id, second.training.activeScenario.id);
  assert.notEqual(first.users[0].id, second.users[0].id);
});

test("hidden scenario state is not exposed through frontend source or public APIs", async () => {
  resetChallenge("invoices.read");
  const scenario = activeScenario();
  const alice = await clientFor("alice");

  const status = await request("/api/training/status");
  const me = await alice.request("/api/auth/me");
  const history = await alice.request("/api/researcher/history");
  const apiText = JSON.stringify([status.data, me.data, history.data]);
  const frontendSource = fs.readFileSync(path.resolve("public/app.js"), "utf8");

  for (const secret of [scenario.routeKey, scenario.publicId, scenario.objectId, scenario.boundary, scenario.impact, scenario.fix]) {
    assert.ok(secret);
    assert.equal(apiText.includes(secret), false, `${secret} leaked through API responses`);
    assert.equal(frontendSource.includes(secret), false, `${secret} leaked through frontend source`);
  }
});

async function exploitSelectedScenario() {
  const scenario = activeScenario();

  switch (scenario.routeKey) {
    case "documents.read": {
      const attacker = await clientById(scenario.attackerUserId);
      const response = await attacker.request(`/api/v2/documents/${scenario.objectId}`);
      assert.equal(response.status, 200);
      assert.equal(response.data.document.id, scenario.objectId);
      break;
    }
    case "tasks.modify": {
      const attacker = await clientById(scenario.attackerUserId);
      const response = await attacker.request(`/api/v2/tasks/${scenario.objectId}`, {
        method: "PATCH",
        body: { status: "in_progress", priority: "high" }
      });
      assert.equal(response.status, 200);
      assert.equal(response.data.task.id, scenario.objectId);
      assert.equal(loadDb().tasks.find((task) => task.id === scenario.objectId).status, "in_progress");
      break;
    }
    case "files.delete": {
      const attacker = await clientById(scenario.attackerUserId);
      const response = await attacker.request(`/api/v2/files/${scenario.objectId}`, { method: "DELETE" });
      assert.equal(response.status, 403);
      assert.equal(loadDb().files.find((file) => file.id === scenario.objectId).lifecycle, "deleted");
      break;
    }
    case "support.read": {
      const attacker = await clientById(scenario.attackerUserId);
      const response = await attacker.request(`/api/v1/support/tickets/${scenario.objectId}`);
      assert.equal(response.status, 200);
      assert.equal(response.data.ticket.id, scenario.objectId);
      break;
    }
    case "org.settings.update": {
      const attacker = await clientById(scenario.attackerUserId);
      const response = await attacker.request(`/api/v1/organizations/${scenario.orgId}/settings`, {
        method: "PATCH",
        body: { settings: { sessionTimeoutMinutes: 45 } }
      });
      assert.equal(response.status, 200);
      assert.equal(response.data.organization.settings.sessionTimeoutMinutes, 45);
      break;
    }
    case "webhooks.create": {
      const attacker = await clientById(scenario.attackerUserId);
      const integration = loadDb().integrations.find((item) => item.orgId === scenario.orgId);
      const response = await attacker.request("/api/v1/webhooks", {
        method: "POST",
        body: {
          organizationId: scenario.orgId,
          integrationId: integration.id,
          url: "https://hooks.example.test/research",
          events: ["project.updated"]
        }
      });
      assert.equal(response.status, 201);
      assert.equal(response.data.webhook.orgId, scenario.orgId);
      break;
    }
    case "integrations.update": {
      const attacker = await clientById(scenario.attackerUserId);
      const response = await attacker.request(`/api/v1/integrations/${scenario.objectId}`, {
        method: "PATCH",
        body: { enabled: false, config: { syncCustomers: false } }
      });
      assert.equal(response.status, 200);
      assert.equal(response.data.integration.enabled, false);
      break;
    }
    case "customers.list": {
      const attacker = await clientById(scenario.attackerUserId);
      const response = await attacker.request(`/api/v2/customers?organizationId=${scenario.victimOrgId}`);
      assert.equal(response.status, 200);
      assert.ok(response.data.data.every((customer) => customer.orgId === scenario.victimOrgId));
      break;
    }
    case "invoices.read": {
      const attacker = await clientById(scenario.attackerUserId);
      const response = await attacker.request(`/api/v2/billing/invoices/${scenario.objectId}`);
      assert.equal(response.status, 200);
      assert.equal(response.data.invoice.id, scenario.objectId);
      break;
    }
    case "mobile.report.summary": {
      const response = await request(`/api/mobile/v1/reports/${scenario.objectId}/summary`);
      assert.equal(response.status, 200);
      assert.equal(response.data.report.id, scenario.objectId);
      break;
    }
    case "legacy.project.configuration": {
      const attacker = await clientById(scenario.attackerUserId);
      const response = await attacker.request(`/api/legacy/v1/projects/${scenario.objectId}/configuration`, {
        method: "PATCH",
        body: { health: "watch", settings: { externalSharing: true } }
      });
      assert.equal(response.status, 200);
      assert.equal(response.data.project.health, "watch");
      break;
    }
    case "projects.read.stale-team": {
      const manager = await clientFor("charlie");
      const remove = await manager.request(`/api/v1/teams/${scenario.staleTeamId}/members/${scenario.attackerUserId}`, {
        method: "DELETE"
      });
      assert.equal(remove.status, 200);

      const attacker = await clientById(scenario.attackerUserId);
      const response = await attacker.request(`/api/v2/projects/${scenario.objectId}`);
      assert.equal(response.status, 200);
      assert.equal(response.data.project.id, scenario.objectId);
      break;
    }
    case "reports.export": {
      const attacker = await clientById(scenario.attackerUserId);
      const response = await attacker.request(`/api/v1/reports/${scenario.objectId}/export`, {
        method: "POST",
        body: { format: "xlsx" }
      });
      assert.equal(response.status, 202);
      assert.equal(response.data.job.reportId, scenario.objectId);
      break;
    }
    case "email.change.verify": {
      const attacker = await clientById(scenario.attackerUserId);
      const start = await attacker.request("/api/v1/account/email-change/start", {
        method: "POST",
        body: { newEmail: `research-${Date.now()}@example.test` }
      });
      assert.equal(start.status, 201);

      const verify = await attacker.request("/api/v1/account/email-change/verify", {
        method: "POST",
        body: {
          requestId: start.data.request.id,
          code: start.data.delivery.previewCode,
          userId: activeScenario().victimUserId
        }
      });
      assert.equal(verify.status, 200);
      assert.equal(verify.data.request.appliedTo.id, activeScenario().victimUserId);
      break;
    }
    case "api.projects.update": {
      const apiKey = loadDb().apiKeys.find((key) => key.id === scenario.apiKeyId);
      const response = await request(`/api/v3/projects/${scenario.objectId}`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${apiKey.token}` },
        body: { name: "Read key write test" }
      });
      assert.equal(response.status, 200);
      assert.equal(response.data.project.id, scenario.objectId);
      break;
    }
    case "shared.document.read": {
      const response = await request(`/api/share/documents/${scenario.sharedToken}?documentId=${scenario.objectId}`);
      assert.equal(response.status, 200);
      assert.equal(response.data.document.id, scenario.objectId);
      break;
    }
    default:
      throw new Error(`No exploit helper for ${scenario.routeKey}`);
  }
}

function resetChallenge(routeKey) {
  return resetDb({
    forceRouteKey: routeKey,
    seed: `${routeKey}-${Date.now()}-${Math.random()}`
  });
}

function activeScenario() {
  return loadDb().training.activeScenario;
}

function user(handle) {
  return loadDb().users.find((item) => item.handle === handle);
}

function orgByIndex(index) {
  return loadDb().organizations[index];
}

async function clientFor(handle) {
  return clientById(user(handle).id);
}

async function clientById(userId) {
  const client = makeClient();
  await client.login(userId);
  return client;
}

function makeClient() {
  return {
    cookie: null,
    csrfToken: null,
    async login(userId) {
      const response = await request("/api/auth/login", {
        method: "POST",
        body: { userId },
        jar: this
      });
      assert.equal(response.status, 200);
      this.csrfToken = response.data.csrfToken;
      return response;
    },
    async request(pathname, options = {}) {
      const headers = { ...(options.headers || {}) };
      if (this.cookie) headers.Cookie = this.cookie;
      if (this.csrfToken && ["POST", "PATCH", "PUT", "DELETE"].includes(options.method || "GET") && !headers.Authorization) {
        headers["X-CSRF-Token"] = this.csrfToken;
      }
      return request(pathname, { ...options, headers, jar: this });
    }
  };
}

async function request(pathname, options = {}) {
  const headers = { Accept: "application/json", ...(options.headers || {}) };
  let rawBody;
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    rawBody = JSON.stringify(options.body);
  }

  const response = await invokeHandler({
    method: options.method || "GET",
    url: pathname,
    headers,
    body: rawBody
  });
  const setCookie = response.headers["Set-Cookie"] || response.headers["set-cookie"];
  if (options.jar && setCookie) {
    options.jar.cookie = setCookie.split(";")[0];
  }
  const text = response.body;
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  return {
    status: response.status,
    data,
    headers: response.headers
  };
}

async function invokeHandler({ method, url, headers, body }) {
  const normalizedHeaders = Object.fromEntries(
    Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value])
  );
  const req = Readable.from(body ? [Buffer.from(body)] : []);
  req.method = method;
  req.url = url;
  req.headers = normalizedHeaders;

  return new Promise((resolve, reject) => {
    const chunks = [];
    const response = {
      status: 200,
      headers: {},
      writeHead(status, responseHeaders = {}) {
        this.status = status;
        this.headers = responseHeaders;
      },
      end(chunk) {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        resolve({
          status: this.status,
          headers: this.headers,
          body: Buffer.concat(chunks).toString("utf8")
        });
      }
    };

    Promise.resolve(handler(req, response)).catch(reject);
  });
}
