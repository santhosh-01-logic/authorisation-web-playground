import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadDb, resetDb, saveDb } from "./db.js";
import {
  anyMembership,
  canAccessOrg,
  canDeleteFile,
  canExportReport,
  canManageBilling,
  canManageIntegrations,
  canManageOrg,
  canManageTeam,
  canOwnOrg,
  canReadDocument,
  canReadFile,
  canReadInvoice,
  canReadProject,
  canReadReport,
  canReadSupportTicket,
  canReadTask,
  canWriteDocument,
  canWriteInvoice,
  canWriteProject,
  canWriteSupportTicket,
  canWriteTask,
  hasApiScope,
  hasRoleAtLeast,
  membership,
  planAllows
} from "./policies.js";
import { markLifecycleTransition, scenarioAllows } from "./scenario.js";
import { addDays, now, publicUser, token, uuid } from "./util.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(__dirname, "../public");
const mutatingMethods = new Set(["POST", "PATCH", "PUT", "DELETE"]);
const csrfExempt = new Set(["/api/auth/login", "/api/auth/logout", "/api/training/reset"]);

const routes = [];

function route(method, pattern, handler) {
  routes.push({ method, pattern, handler });
}

export function createHandler() {
  registerRoutesOnce();
  return async function handler(req, res) {
    const started = Date.now();
    const db = loadDb();
    const url = new URL(req.url, "http://localhost");
    const ctx = {
      req,
      res,
      url,
      db,
      status: 404,
      sent: false,
      params: {},
      body: null,
      auth: null,
      started
    };

    try {
      ctx.body = await parseBody(req);
      ctx.auth = authenticate(db, req);

      if (url.pathname.startsWith("/api/") || url.pathname === "/graphql") {
        trackRequestStart(db, ctx);
        if (!csrfExempt.has(url.pathname) && mutatingMethods.has(req.method) && ctx.auth?.type === "session") {
          const sentToken = req.headers["x-csrf-token"];
          if (!sentToken || sentToken !== ctx.auth.webSession.csrfToken) {
            return send(ctx, 403, { error: { code: "CSRF_TOKEN_INVALID", message: "The request could not be validated." } });
          }
        }
        const matched = routes.find((candidate) => {
          if (candidate.method !== req.method) return false;
          const params = matchPattern(candidate.pattern, url.pathname);
          if (!params) return false;
          ctx.params = params;
          return true;
        });
        if (!matched) {
          return send(ctx, 404, { error: { code: "NOT_FOUND", message: "No route matches this request." } });
        }
        await matched.handler(ctx);
        return;
      }

      await serveStatic(ctx);
    } catch (error) {
      console.error(error);
      if (!ctx.sent) {
        send(ctx, 500, { error: { code: "SERVER_ERROR", message: "The request could not be completed." } });
      }
    } finally {
      if (ctx.url.pathname.startsWith("/api/") || ctx.url.pathname === "/graphql") {
        trackRequestEnd(ctx.db, ctx);
      }
      saveDb(ctx.db);
    }
  };
}

let registered = false;

function registerRoutesOnce() {
  if (registered) return;
  registered = true;

  route("GET", "/api/training/status", trainingStatus);
  route("POST", "/api/training/reset", resetTraining);
  route("POST", "/api/auth/login", login);
  route("POST", "/api/auth/logout", logout);
  route("GET", "/api/auth/me", me);

  route("GET", "/api/v1/dashboard", dashboard);
  route("GET", "/api/v1/organizations", listOrganizations);
  route("GET", "/api/v1/organizations/:orgId", getOrganization);
  route("PATCH", "/api/v1/organizations/:orgId/settings", updateOrganizationSettings);
  route("GET", "/api/v1/organizations/:orgId/members", listMembers);
  route("PATCH", "/api/v1/organizations/:orgId/members/:userId/role", updateMemberRole);
  route("GET", "/api/v1/organizations/:orgId/audit-logs", listAuditLogs);

  route("GET", "/api/v1/teams", listTeams);
  route("GET", "/api/v1/teams/:teamId", getTeam);
  route("DELETE", "/api/v1/teams/:teamId/members/:userId", removeTeamMember);
  route("POST", "/api/v1/teams/:teamId/members", addTeamMember);

  route("GET", "/api/v2/projects", listProjects);
  route("GET", "/api/v2/projects/:projectId", getProject);
  route("PATCH", "/api/v2/projects/:projectId", updateProject);
  route("POST", "/api/v2/projects/:projectId/archive", archiveProject);
  route("GET", "/api/v2/projects/:projectId/tasks", listProjectTasks);
  route("PATCH", "/api/legacy/v1/projects/:projectId/configuration", updateProjectConfigurationLegacy);

  route("GET", "/api/v2/tasks/:taskId", getTask);
  route("PATCH", "/api/v2/tasks/:taskId", updateTask);

  route("GET", "/api/v2/documents", listDocuments);
  route("GET", "/api/v2/documents/:documentId", getDocument);
  route("PUT", "/api/v2/documents/:documentId", updateDocument);
  route("DELETE", "/api/v2/documents/:documentId", deleteDocument);

  route("GET", "/api/v2/files", listFiles);
  route("GET", "/api/v2/files/:fileId/download", downloadFile);
  route("DELETE", "/api/v2/files/:fileId", deleteFile);

  route("GET", "/api/v1/messages", listMessages);
  route("GET", "/api/v1/notifications", listNotifications);
  route("GET", "/api/v2/calendar", listCalendar);

  route("GET", "/api/v2/customers", listCustomers);
  route("GET", "/api/v2/customers/:customerId", getCustomer);
  route("PATCH", "/api/v2/customers/:customerId", updateCustomer);

  route("GET", "/api/v2/billing/invoices", listInvoices);
  route("GET", "/api/v2/billing/invoices/:invoiceId", getInvoice);
  route("PATCH", "/api/v2/billing/invoices/:invoiceId", updateInvoice);
  route("GET", "/api/v2/billing/payments", listPayments);

  route("GET", "/api/v1/reports", listReports);
  route("GET", "/api/v1/reports/:reportId", getReport);
  route("POST", "/api/v1/reports/:reportId/export", exportReport);
  route("GET", "/api/mobile/v1/reports/:reportId/summary", mobileReportSummary);

  route("GET", "/api/v1/integrations", listIntegrations);
  route("PATCH", "/api/v1/integrations/:integrationId", updateIntegration);
  route("GET", "/api/v1/webhooks", listWebhooks);
  route("POST", "/api/v1/webhooks", createWebhook);
  route("GET", "/api/integrations/v1/webhooks/:webhookId/deliveries", listWebhookDeliveries);

  route("GET", "/api/v1/developer/api-keys", listApiKeys);
  route("POST", "/api/v1/developer/api-keys", createApiKey);
  route("GET", "/api/v3/projects/:projectId", developerGetProject);
  route("PATCH", "/api/v3/projects/:projectId", developerUpdateProject);

  route("GET", "/api/v1/support/tickets", listTickets);
  route("GET", "/api/v1/support/tickets/:ticketId", getTicket);
  route("PATCH", "/api/v1/support/tickets/:ticketId", updateTicket);

  route("GET", "/api/v1/invitations", listInvitations);
  route("POST", "/api/v1/invitations", createInvitation);
  route("POST", "/api/v1/invitations/:invitationId/revoke", revokeInvitation);
  route("POST", "/api/v1/invitations/:token/accept", acceptInvitation);

  route("POST", "/api/v1/account/email-change/start", startEmailChange);
  route("POST", "/api/v1/account/email-change/verify", verifyEmailChange);
  route("GET", "/api/v1/account/security", securitySettings);

  route("GET", "/api/share/documents/:shareToken", readSharedDocument);
  route("GET", "/api/share/files/:shareToken", readSharedFile);

  route("POST", "/graphql", graphQl);

  route("GET", "/api/researcher/history", requestHistory);
  route("POST", "/api/researcher/verify", verifyFinding);
}

async function parseBody(req) {
  if (!mutatingMethods.has(req.method) && req.method !== "POST") return null;
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return null;
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) return null;
  const contentType = req.headers["content-type"] || "";
  if (contentType.includes("application/json")) {
    try {
      return JSON.parse(raw);
    } catch {
      return {};
    }
  }
  return Object.fromEntries(new URLSearchParams(raw));
}

function authenticate(db, req) {
  const authorization = req.headers.authorization || "";
  if (authorization.startsWith("Bearer ")) {
    const bearer = authorization.slice("Bearer ".length).trim();
    const apiKey = db.apiKeys.find((key) => key.token === bearer && key.status === "active");
    if (apiKey) {
      return {
        type: "apiKey",
        apiKey,
        user: db.users.find((u) => u.id === apiKey.ownerId)
      };
    }
  }

  const cookies = parseCookies(req.headers.cookie || "");
  const sessionToken = cookies.nx_session;
  if (!sessionToken) return null;
  const webSession = db.webSessions.find((s) => s.token === sessionToken && s.expiresAt > now());
  if (!webSession) return null;
  const user = db.users.find((u) => u.id === webSession.userId && u.status === "active");
  if (!user) return null;
  return { type: "session", webSession, user };
}

function parseCookies(cookieHeader) {
  return Object.fromEntries(
    cookieHeader
      .split(";")
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const index = part.indexOf("=");
        return [part.slice(0, index), decodeURIComponent(part.slice(index + 1))];
      })
  );
}

function requireUser(ctx) {
  if (ctx.auth?.user) return ctx.auth.user;
  send(ctx, 401, { error: { code: "AUTHENTICATION_REQUIRED", message: "Sign in to continue." } });
  return null;
}

function requireApiKey(ctx) {
  if (ctx.auth?.type === "apiKey" && ctx.auth.apiKey) return ctx.auth.apiKey;
  send(ctx, 401, { error: { code: "API_KEY_REQUIRED", message: "A valid API key is required." } });
  return null;
}

function send(ctx, status, payload, headers = {}) {
  if (ctx.sent) return;
  ctx.status = status;
  ctx.sent = true;
  const responseHeaders = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...headers
  };
  ctx.res.writeHead(status, responseHeaders);
  ctx.res.end(JSON.stringify(payload, null, 2));
}

function noContent(ctx, status = 204, headers = {}) {
  if (ctx.sent) return;
  ctx.status = status;
  ctx.sent = true;
  ctx.res.writeHead(status, { "Cache-Control": "no-store", ...headers });
  ctx.res.end();
}

function forbidden(ctx, message = "You do not have permission to perform this action.") {
  return send(ctx, 403, { error: { code: "FORBIDDEN", message } });
}

function notFound(ctx, message = "The requested resource was not found.") {
  return send(ctx, 404, { error: { code: "NOT_FOUND", message } });
}

function matchPattern(pattern, pathname) {
  const expected = pattern.split("/").filter(Boolean);
  const actual = pathname.split("/").filter(Boolean);
  if (expected.length !== actual.length) return null;
  const params = {};
  for (let index = 0; index < expected.length; index += 1) {
    const part = expected[index];
    if (part.startsWith(":")) {
      params[part.slice(1)] = decodeURIComponent(actual[index]);
      continue;
    }
    if (part !== actual[index]) return null;
  }
  return params;
}

async function serveStatic(ctx) {
  const pathname = ctx.url.pathname === "/" ? "/index.html" : ctx.url.pathname;
  const requested = path.normalize(path.join(publicDir, pathname));
  if (!requested.startsWith(publicDir)) return notFound(ctx);
  if (!fs.existsSync(requested) || fs.statSync(requested).isDirectory()) {
    return notFound(ctx);
  }
  const ext = path.extname(requested).toLowerCase();
  const type =
    ext === ".html"
      ? "text/html; charset=utf-8"
      : ext === ".css"
        ? "text/css; charset=utf-8"
        : ext === ".js"
          ? "text/javascript; charset=utf-8"
          : ext === ".svg"
            ? "image/svg+xml"
            : "application/octet-stream";
  ctx.status = 200;
  ctx.sent = true;
  ctx.res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" });
  fs.createReadStream(requested).pipe(ctx.res);
}

function trainingStatus(ctx) {
  const db = ctx.db;
  const accounts = db.users.map((user) => ({
    id: user.id,
    name: user.name,
    displayName: user.displayName,
    email: user.email,
    title: user.title,
    avatar: user.avatar,
    color: user.color,
    organizations: db.memberships
      .filter((m) => m.userId === user.id && m.status === "active")
      .map((m) => {
        const org = db.organizations.find((o) => o.id === m.orgId);
        return { id: org.id, name: org.name, role: m.role, plan: org.plan };
      })
  }));
  send(ctx, 200, {
    app: "Nexora",
    environment: "Authorization Research Environment",
    session: {
      id: db.training.sessionId,
      createdAt: db.training.createdAt,
      difficulty: db.training.difficulty,
      solved: Boolean(db.training.solved)
    },
    accounts
  });
}

function resetTraining(ctx) {
  const difficulty = ctx.body?.difficulty ? Number(ctx.body.difficulty) : undefined;
  const oldSession = ctx.db.training.sessionId;
  const db = resetDb({ difficulty });
  ctx.db = db;
  send(ctx, 201, {
    session: {
      id: db.training.sessionId,
      previousId: oldSession,
      createdAt: db.training.createdAt,
      difficulty: db.training.difficulty
    }
  });
}

function login(ctx) {
  const userId = ctx.body?.userId;
  const user = ctx.db.users.find((u) => u.id === userId && u.status === "active");
  if (!user) return send(ctx, 400, { error: { code: "INVALID_ACCOUNT", message: "Choose a valid training account." } });
  const webSession = {
    token: token(24),
    csrfToken: token(16),
    userId: user.id,
    createdAt: now(),
    expiresAt: addDays(1)
  };
  ctx.db.webSessions.push(webSession);
  send(
    ctx,
    200,
    {
      user: decorateUser(ctx.db, user),
      csrfToken: webSession.csrfToken
    },
    {
      "Set-Cookie": `nx_session=${encodeURIComponent(webSession.token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400`
    }
  );
}

function logout(ctx) {
  const sessionToken = parseCookies(ctx.req.headers.cookie || "").nx_session;
  if (sessionToken) {
    ctx.db.webSessions = ctx.db.webSessions.filter((session) => session.token !== sessionToken);
  }
  noContent(ctx, 204, {
    "Set-Cookie": "nx_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0"
  });
}

function me(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  send(ctx, 200, {
    user: decorateUser(ctx.db, user),
    csrfToken: ctx.auth.type === "session" ? ctx.auth.webSession.csrfToken : null
  });
}

function dashboard(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const orgs = ctx.db.organizations.filter((org) => canAccessOrg(ctx.db, user.id, org.id));
  const accessibleProjects = ctx.db.projects.filter((project) => canReadProject(ctx.db, user.id, project));
  const notifications = ctx.db.notifications.filter((n) => n.userId === user.id).slice(0, 8);
  const recentActivity = ctx.db.auditLogs
    .filter((log) => canAccessOrg(ctx.db, user.id, log.orgId))
    .slice(-8)
    .reverse()
    .map((log) => decorateAudit(ctx.db, log));
  send(ctx, 200, {
    user: decorateUser(ctx.db, user),
    organizations: orgs.map((org) => decorateOrg(ctx.db, org, user.id)),
    metrics: {
      projects: accessibleProjects.length,
      tasks: ctx.db.tasks.filter((task) => canReadTask(ctx.db, user.id, task)).length,
      documents: ctx.db.documents.filter((document) => canReadDocument(ctx.db, user.id, document)).length,
      notifications: notifications.length
    },
    notifications,
    recentActivity,
    projects: accessibleProjects.slice(0, 6).map((project) => decorateProject(ctx.db, project))
  });
}

function listOrganizations(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  send(ctx, 200, {
    data: ctx.db.organizations
      .filter((org) => canAccessOrg(ctx.db, user.id, org.id))
      .map((org) => decorateOrg(ctx.db, org, user.id))
  });
}

function getOrganization(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const org = ctx.db.organizations.find((o) => o.id === ctx.params.orgId);
  if (!org) return notFound(ctx);
  if (!canAccessOrg(ctx.db, user.id, org.id)) return forbidden(ctx);
  send(ctx, 200, { organization: decorateOrg(ctx.db, org, user.id, true) });
}

function updateOrganizationSettings(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const org = ctx.db.organizations.find((o) => o.id === ctx.params.orgId);
  if (!org) return notFound(ctx);
  const allowed =
    canManageOrg(ctx.db, user.id, org.id) ||
    scenarioAllows(ctx.db, "org.settings.update", {
      userId: user.id,
      orgId: org.id,
      objectId: org.id,
      operation: "modify"
    });
  if (!allowed) return forbidden(ctx);
  const next = ctx.body?.settings || ctx.body || {};
  org.settings = {
    ...org.settings,
    ...pickFields(next, ["domainRestriction", "defaultProjectVisibility", "sessionTimeoutMinutes", "invoiceApprovals", "auditRetentionDays"])
  };
  org.updatedAt = now();
  addAudit(ctx.db, org.id, user.id, "organization.settings.updated", "organization", org.id);
  send(ctx, 200, { organization: decorateOrg(ctx.db, org, user.id, true) });
}

function listMembers(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  if (!canAccessOrg(ctx.db, user.id, ctx.params.orgId)) return forbidden(ctx);
  recordRolesSeen(ctx.db, ctx.params.orgId);
  send(ctx, 200, {
    data: ctx.db.memberships
      .filter((m) => m.orgId === ctx.params.orgId)
      .map((m) => decorateMembership(ctx.db, m))
  });
}

function updateMemberRole(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  if (!canOwnOrg(ctx.db, user.id, ctx.params.orgId)) return forbidden(ctx);
  const membershipRecord = ctx.db.memberships.find(
    (m) => m.orgId === ctx.params.orgId && m.userId === ctx.params.userId
  );
  if (!membershipRecord) return notFound(ctx);
  const role = ctx.body?.role;
  if (!["owner", "admin", "manager", "member", "viewer"].includes(role)) {
    return send(ctx, 400, { error: { code: "INVALID_ROLE", message: "Choose a supported role." } });
  }
  membershipRecord.role = role;
  membershipRecord.updatedAt = now();
  addAudit(ctx.db, ctx.params.orgId, user.id, "member.role.updated", "user", ctx.params.userId);
  send(ctx, 200, { member: decorateMembership(ctx.db, membershipRecord) });
}

function listAuditLogs(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  if (!hasRoleAtLeast(ctx.db, user.id, ctx.params.orgId, "admin")) return forbidden(ctx);
  send(ctx, 200, {
    data: ctx.db.auditLogs
      .filter((log) => log.orgId === ctx.params.orgId)
      .slice(-50)
      .reverse()
      .map((log) => decorateAudit(ctx.db, log))
  });
}

function listTeams(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const orgId = ctx.url.searchParams.get("organizationId");
  if (!orgId || !canAccessOrg(ctx.db, user.id, orgId)) return forbidden(ctx);
  send(ctx, 200, {
    data: ctx.db.teams
      .filter((team) => team.orgId === orgId)
      .map((team) => decorateTeam(ctx.db, team))
  });
}

function getTeam(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const team = ctx.db.teams.find((t) => t.id === ctx.params.teamId);
  if (!team) return notFound(ctx);
  if (!canAccessOrg(ctx.db, user.id, team.orgId)) return forbidden(ctx);
  send(ctx, 200, { team: decorateTeam(ctx.db, team, true) });
}

function removeTeamMember(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const team = ctx.db.teams.find((t) => t.id === ctx.params.teamId);
  if (!team) return notFound(ctx);
  if (!canManageTeam(ctx.db, user.id, team)) return forbidden(ctx);
  team.memberIds = team.memberIds.filter((id) => id !== ctx.params.userId);
  team.updatedAt = now();
  markLifecycleTransition(ctx.db, `team:${team.id}:remove:${ctx.params.userId}`);
  addAudit(ctx.db, team.orgId, user.id, "team.member.removed", "user", ctx.params.userId);
  send(ctx, 200, { team: decorateTeam(ctx.db, team, true) });
}

function addTeamMember(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const team = ctx.db.teams.find((t) => t.id === ctx.params.teamId);
  if (!team) return notFound(ctx);
  if (!canManageTeam(ctx.db, user.id, team)) return forbidden(ctx);
  const userId = ctx.body?.userId;
  if (!membership(ctx.db, userId, team.orgId)) {
    return send(ctx, 400, { error: { code: "INVALID_MEMBER", message: "The user is not an active organization member." } });
  }
  if (!team.memberIds.includes(userId)) team.memberIds.push(userId);
  team.updatedAt = now();
  addAudit(ctx.db, team.orgId, user.id, "team.member.added", "user", userId);
  send(ctx, 201, { team: decorateTeam(ctx.db, team, true) });
}

function listProjects(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const orgId = ctx.url.searchParams.get("organizationId");
  if (!orgId || !canAccessOrg(ctx.db, user.id, orgId)) return forbidden(ctx);
  const search = (ctx.url.searchParams.get("search") || "").toLowerCase();
  const page = Number(ctx.url.searchParams.get("page") || 1);
  const pageSize = Math.min(Number(ctx.url.searchParams.get("limit") || 10), 50);
  let projects = ctx.db.projects.filter((project) => project.orgId === orgId && canReadProject(ctx.db, user.id, project));
  if (search) {
    projects = projects.filter((project) => `${project.name} ${project.ref}`.toLowerCase().includes(search));
  }
  send(ctx, 200, paginate(projects.map((project) => decorateProject(ctx.db, project)), page, pageSize));
}

function getProject(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const project = ctx.db.projects.find((p) => p.id === ctx.params.projectId);
  if (!project) return notFound(ctx);
  const allowed =
    canReadProject(ctx.db, user.id, project) ||
    scenarioAllows(ctx.db, "projects.read.stale-team", {
      userId: user.id,
      objectId: project.id,
      orgId: project.orgId,
      operation: "read"
    });
  if (!allowed) return forbidden(ctx);
  send(ctx, 200, { project: decorateProject(ctx.db, project, true) });
}

function updateProject(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const project = ctx.db.projects.find((p) => p.id === ctx.params.projectId);
  if (!project) return notFound(ctx);
  if (!canWriteProject(ctx.db, user.id, project)) return forbidden(ctx);
  applyProjectUpdate(project, ctx.body);
  addAudit(ctx.db, project.orgId, user.id, "project.updated", "project", project.id);
  send(ctx, 200, { project: decorateProject(ctx.db, project, true) });
}

function updateProjectConfigurationLegacy(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const project = ctx.db.projects.find((p) => p.id === ctx.params.projectId);
  if (!project) return notFound(ctx);
  const allowed =
    canWriteProject(ctx.db, user.id, project) ||
    scenarioAllows(ctx.db, "legacy.project.configuration", {
      userId: user.id,
      objectId: project.id,
      orgId: project.orgId,
      operation: "modify",
      alternate: true
    });
  if (!allowed) return forbidden(ctx);
  applyProjectUpdate(project, ctx.body);
  addAudit(ctx.db, project.orgId, user.id, "project.configuration.updated", "project", project.id);
  send(ctx, 200, { project: decorateProject(ctx.db, project, true), route: "legacy" });
}

function archiveProject(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const project = ctx.db.projects.find((p) => p.id === ctx.params.projectId);
  if (!project) return notFound(ctx);
  if (!canWriteProject(ctx.db, user.id, project)) return forbidden(ctx);
  project.lifecycle = "archived";
  project.updatedAt = now();
  addAudit(ctx.db, project.orgId, user.id, "project.archived", "project", project.id);
  send(ctx, 200, { project: decorateProject(ctx.db, project, true) });
}

function listProjectTasks(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const project = ctx.db.projects.find((p) => p.id === ctx.params.projectId);
  if (!project) return notFound(ctx);
  if (!canReadProject(ctx.db, user.id, project)) return forbidden(ctx);
  send(ctx, 200, {
    data: ctx.db.tasks
      .filter((task) => task.projectId === project.id)
      .map((task) => decorateTask(ctx.db, task))
  });
}

function getTask(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const task = ctx.db.tasks.find((t) => t.id === ctx.params.taskId);
  if (!task) return notFound(ctx);
  if (!canReadTask(ctx.db, user.id, task)) return forbidden(ctx);
  send(ctx, 200, { task: decorateTask(ctx.db, task, true) });
}

function updateTask(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const task = ctx.db.tasks.find((t) => t.id === ctx.params.taskId);
  if (!task) return notFound(ctx);
  const allowed =
    canWriteTask(ctx.db, user.id, task) ||
    scenarioAllows(ctx.db, "tasks.modify", {
      userId: user.id,
      objectId: task.id,
      orgId: task.orgId,
      operation: "modify"
    });
  if (!allowed) return forbidden(ctx);
  Object.assign(task, pickFields(ctx.body || {}, ["title", "status", "priority", "dueAt", "assigneeId"]));
  task.updatedAt = now();
  addAudit(ctx.db, task.orgId, user.id, "task.updated", "task", task.id);
  send(ctx, 200, { task: decorateTask(ctx.db, task, true) });
}

function listDocuments(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const projectId = ctx.url.searchParams.get("projectId");
  const orgId = ctx.url.searchParams.get("organizationId");
  let documents = ctx.db.documents;
  if (projectId) documents = documents.filter((document) => document.projectId === projectId);
  if (orgId) documents = documents.filter((document) => document.orgId === orgId);
  documents = documents.filter((document) => canReadDocument(ctx.db, user.id, document));
  send(ctx, 200, {
    data: documents.map((document) => decorateDocument(ctx.db, document))
  });
}

function getDocument(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const document = ctx.db.documents.find((d) => d.id === ctx.params.documentId);
  if (!document) return notFound(ctx);
  const allowed =
    canReadDocument(ctx.db, user.id, document) ||
    scenarioAllows(ctx.db, "documents.read", {
      userId: user.id,
      objectId: document.id,
      orgId: document.orgId,
      operation: "read"
    });
  if (!allowed) return forbidden(ctx);
  send(ctx, 200, { document: decorateDocument(ctx.db, document, true) });
}

function updateDocument(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const document = ctx.db.documents.find((d) => d.id === ctx.params.documentId);
  if (!document) return notFound(ctx);
  if (!canWriteDocument(ctx.db, user.id, document)) return forbidden(ctx);
  Object.assign(document, pickFields(ctx.body || {}, ["title", "body", "visibility", "classification"]));
  document.updatedAt = now();
  addAudit(ctx.db, document.orgId, user.id, "document.updated", "document", document.id);
  send(ctx, 200, { document: decorateDocument(ctx.db, document, true) });
}

function deleteDocument(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const document = ctx.db.documents.find((d) => d.id === ctx.params.documentId);
  if (!document) return notFound(ctx);
  if (!canWriteDocument(ctx.db, user.id, document)) return forbidden(ctx);
  document.lifecycle = "deleted";
  document.updatedAt = now();
  addAudit(ctx.db, document.orgId, user.id, "document.deleted", "document", document.id);
  noContent(ctx);
}

function listFiles(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const projectId = ctx.url.searchParams.get("projectId");
  const orgId = ctx.url.searchParams.get("organizationId");
  let files = ctx.db.files;
  if (projectId) files = files.filter((file) => file.projectId === projectId);
  if (orgId) files = files.filter((file) => file.orgId === orgId);
  files = files.filter((file) => canReadFile(ctx.db, user.id, file));
  send(ctx, 200, { data: files.map((file) => decorateFile(ctx.db, file)) });
}

function downloadFile(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const file = ctx.db.files.find((f) => f.id === ctx.params.fileId);
  if (!file) return notFound(ctx);
  if (!canReadFile(ctx.db, user.id, file)) return forbidden(ctx);
  send(ctx, 200, {
    file: decorateFile(ctx.db, file, true),
    download: {
      url: `/downloads/${encodeURIComponent(file.storageKey)}`,
      expiresAt: addDays(1),
      contentDisposition: `attachment; filename="${file.filename}"`
    }
  });
}

function deleteFile(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const file = ctx.db.files.find((f) => f.id === ctx.params.fileId);
  if (!file) return notFound(ctx);
  const scenarioAllowed = scenarioAllows(ctx.db, "files.delete", {
    userId: user.id,
    objectId: file.id,
    orgId: file.orgId,
    operation: "delete"
  });
  if (!canDeleteFile(ctx.db, user.id, file) && !scenarioAllowed) return forbidden(ctx);
  file.lifecycle = "deleted";
  file.deletedAt = now();
  addAudit(ctx.db, file.orgId, user.id, "file.deleted", "file", file.id);
  if (scenarioAllowed && ctx.db.training.activeScenario.sideEffectStatus === 403) {
    return send(ctx, 403, { error: { code: "FILE_DELETE_REVIEW", message: "The file operation is pending review." } });
  }
  noContent(ctx);
}

function listMessages(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const teamId = ctx.url.searchParams.get("teamId");
  const team = ctx.db.teams.find((t) => t.id === teamId);
  if (!team || !canAccessOrg(ctx.db, user.id, team.orgId)) return forbidden(ctx);
  send(ctx, 200, {
    data: ctx.db.messages
      .filter((message) => message.teamId === team.id)
      .map((message) => decorateMessage(ctx.db, message))
  });
}

function listNotifications(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  send(ctx, 200, {
    data: ctx.db.notifications
      .filter((notification) => notification.userId === user.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  });
}

function listCalendar(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const orgId = ctx.url.searchParams.get("organizationId");
  if (!orgId || !canAccessOrg(ctx.db, user.id, orgId)) return forbidden(ctx);
  send(ctx, 200, {
    data: ctx.db.calendarEvents
      .filter((event) => event.orgId === orgId)
      .map((event) => ({ ...event, project: decorateProject(ctx.db, ctx.db.projects.find((p) => p.id === event.projectId)) }))
  });
}

function listCustomers(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const orgId = ctx.url.searchParams.get("organizationId");
  if (!orgId) return send(ctx, 400, { error: { code: "ORGANIZATION_REQUIRED", message: "organizationId is required." } });
  const allowed =
    canAccessOrg(ctx.db, user.id, orgId) ||
    scenarioAllows(ctx.db, "customers.list", {
      userId: user.id,
      orgId,
      objectId: ctx.db.customers.find((c) => c.orgId === orgId)?.id,
      operation: "read"
    });
  if (!allowed) return forbidden(ctx);
  send(ctx, 200, {
    data: ctx.db.customers
      .filter((customer) => customer.orgId === orgId)
      .map((customer) => decorateCustomer(ctx.db, customer))
  });
}

function getCustomer(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const customer = ctx.db.customers.find((c) => c.id === ctx.params.customerId);
  if (!customer) return notFound(ctx);
  if (!canAccessOrg(ctx.db, user.id, customer.orgId)) return forbidden(ctx);
  send(ctx, 200, { customer: decorateCustomer(ctx.db, customer, true) });
}

function updateCustomer(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const customer = ctx.db.customers.find((c) => c.id === ctx.params.customerId);
  if (!customer) return notFound(ctx);
  if (!hasRoleAtLeast(ctx.db, user.id, customer.orgId, "manager")) return forbidden(ctx);
  Object.assign(customer, pickFields(ctx.body || {}, ["name", "health", "arrCents"]));
  customer.updatedAt = now();
  addAudit(ctx.db, customer.orgId, user.id, "customer.updated", "customer", customer.id);
  send(ctx, 200, { customer: decorateCustomer(ctx.db, customer, true) });
}

function listInvoices(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const orgId = ctx.url.searchParams.get("organizationId");
  if (!orgId || !canManageBilling(ctx.db, user.id, orgId)) return forbidden(ctx);
  send(ctx, 200, {
    data: ctx.db.invoices
      .filter((invoice) => invoice.orgId === orgId)
      .map((invoice) => decorateInvoice(ctx.db, invoice))
  });
}

function getInvoice(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const invoice = ctx.db.invoices.find((i) => i.id === ctx.params.invoiceId);
  if (!invoice) return notFound(ctx);
  const allowed =
    canReadInvoice(ctx.db, user.id, invoice) ||
    scenarioAllows(ctx.db, "invoices.read", {
      userId: user.id,
      orgId: invoice.orgId,
      objectId: invoice.id,
      operation: "read"
    });
  if (!allowed) return forbidden(ctx);
  send(ctx, 200, { invoice: decorateInvoice(ctx.db, invoice, true) });
}

function updateInvoice(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const invoice = ctx.db.invoices.find((i) => i.id === ctx.params.invoiceId);
  if (!invoice) return notFound(ctx);
  if (!canWriteInvoice(ctx.db, user.id, invoice)) return forbidden(ctx);
  Object.assign(invoice, pickFields(ctx.body || {}, ["status", "memo", "dueAt"]));
  invoice.updatedAt = now();
  addAudit(ctx.db, invoice.orgId, user.id, "invoice.updated", "invoice", invoice.id);
  send(ctx, 200, { invoice: decorateInvoice(ctx.db, invoice, true) });
}

function listPayments(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const orgId = ctx.url.searchParams.get("organizationId");
  if (!orgId || !canManageBilling(ctx.db, user.id, orgId)) return forbidden(ctx);
  send(ctx, 200, {
    data: ctx.db.payments
      .filter((payment) => payment.orgId === orgId)
      .map((payment) => decoratePayment(ctx.db, payment))
  });
}

function listReports(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const orgId = ctx.url.searchParams.get("organizationId");
  if (!orgId || !canAccessOrg(ctx.db, user.id, orgId)) return forbidden(ctx);
  send(ctx, 200, {
    data: ctx.db.reports
      .filter((report) => report.orgId === orgId)
      .map((report) => decorateReport(ctx.db, report, user.id))
  });
}

function getReport(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const report = ctx.db.reports.find((r) => r.id === ctx.params.reportId);
  if (!report) return notFound(ctx);
  if (!canReadReport(ctx.db, user.id, report)) return forbidden(ctx);
  send(ctx, 200, { report: decorateReport(ctx.db, report, user.id, true) });
}

function exportReport(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const report = ctx.db.reports.find((r) => r.id === ctx.params.reportId);
  if (!report) return notFound(ctx);
  const allowed =
    canExportReport(ctx.db, user.id, report) ||
    scenarioAllows(ctx.db, "reports.export", {
      userId: user.id,
      orgId: report.orgId,
      objectId: report.id,
      feature: "advanced-report-export",
      operation: "export"
    });
  if (!allowed) return forbidden(ctx);
  const job = {
    id: uuid(),
    orgId: report.orgId,
    reportId: report.id,
    requestedBy: user.id,
    format: ctx.body?.format || "xlsx",
    status: "queued",
    createdAt: now()
  };
  ctx.db.exportJobs.push(job);
  addAudit(ctx.db, report.orgId, user.id, "report.export.queued", "report", report.id);
  send(ctx, 202, { job });
}

function mobileReportSummary(ctx) {
  const report = ctx.db.reports.find((r) => r.id === ctx.params.reportId);
  if (!report) return notFound(ctx);
  const user = ctx.auth?.user;
  const allowed =
    (user && canReadReport(ctx.db, user.id, report)) ||
    scenarioAllows(ctx.db, "mobile.report.summary", {
      userId: user?.id,
      objectId: report.id,
      orgId: report.orgId,
      requiresAuth: true,
      operation: "read"
    });
  if (!allowed) {
    return send(ctx, user ? 403 : 401, {
      error: { code: user ? "FORBIDDEN" : "AUTHENTICATION_REQUIRED", message: "Report access requires an authorized session." }
    });
  }
  send(ctx, 200, {
    report: {
      id: report.id,
      title: report.title,
      category: report.category,
      updatedAt: report.updatedAt,
      summary: report.summary,
      rows: report.rows
    }
  });
}

function listIntegrations(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const orgId = ctx.url.searchParams.get("organizationId");
  if (!orgId || !canAccessOrg(ctx.db, user.id, orgId)) return forbidden(ctx);
  send(ctx, 200, {
    data: ctx.db.integrations
      .filter((integration) => integration.orgId === orgId)
      .map((integration) => decorateIntegration(ctx.db, integration))
  });
}

function updateIntegration(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const integration = ctx.db.integrations.find((item) => item.id === ctx.params.integrationId);
  if (!integration) return notFound(ctx);
  const allowed =
    canManageIntegrations(ctx.db, user.id, integration.orgId) ||
    scenarioAllows(ctx.db, "integrations.update", {
      userId: user.id,
      orgId: integration.orgId,
      objectId: integration.id,
      operation: "modify"
    });
  if (!allowed) return forbidden(ctx);
  Object.assign(integration, pickFields(ctx.body || {}, ["enabled", "status"]));
  if (ctx.body?.config && typeof ctx.body.config === "object") {
    integration.config = { ...integration.config, ...ctx.body.config };
  }
  integration.updatedAt = now();
  addAudit(ctx.db, integration.orgId, user.id, "integration.updated", "integration", integration.id);
  send(ctx, 200, { integration: decorateIntegration(ctx.db, integration, true) });
}

function listWebhooks(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const orgId = ctx.url.searchParams.get("organizationId");
  if (!orgId || !canAccessOrg(ctx.db, user.id, orgId)) return forbidden(ctx);
  send(ctx, 200, {
    data: ctx.db.webhooks
      .filter((webhook) => webhook.orgId === orgId)
      .map((webhook) => decorateWebhook(ctx.db, webhook))
  });
}

function createWebhook(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const orgId = ctx.body?.organizationId;
  const org = ctx.db.organizations.find((item) => item.id === orgId);
  if (!org) return send(ctx, 400, { error: { code: "ORGANIZATION_REQUIRED", message: "Choose a valid organization." } });
  const allowed =
    canManageIntegrations(ctx.db, user.id, org.id) ||
    scenarioAllows(ctx.db, "webhooks.create", {
      userId: user.id,
      orgId: org.id,
      objectId: org.id,
      operation: "create"
    });
  if (!allowed) return forbidden(ctx);
  const integration = ctx.db.integrations.find((item) => item.id === ctx.body?.integrationId && item.orgId === org.id);
  if (!integration) return send(ctx, 400, { error: { code: "INTEGRATION_REQUIRED", message: "Choose a valid integration." } });
  const webhook = {
    id: uuid(),
    orgId: org.id,
    integrationId: integration.id,
    createdBy: user.id,
    url: String(ctx.body?.url || "").slice(0, 300),
    events: Array.isArray(ctx.body?.events) ? ctx.body.events.slice(0, 8) : ["project.updated"],
    enabled: true,
    secretLast4: token(3).slice(-4),
    createdAt: now()
  };
  ctx.db.webhooks.push(webhook);
  addAudit(ctx.db, org.id, user.id, "webhook.created", "webhook", webhook.id);
  send(ctx, 201, { webhook: decorateWebhook(ctx.db, webhook, true) });
}

function listWebhookDeliveries(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const webhook = ctx.db.webhooks.find((item) => item.id === ctx.params.webhookId);
  if (!webhook) return notFound(ctx);
  if (!canManageIntegrations(ctx.db, user.id, webhook.orgId)) return forbidden(ctx);
  send(ctx, 200, {
    data: ctx.db.webhookDeliveries.filter((delivery) => delivery.webhookId === webhook.id)
  });
}

function listApiKeys(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const orgId = ctx.url.searchParams.get("organizationId");
  if (!orgId || !canAccessOrg(ctx.db, user.id, orgId)) return forbidden(ctx);
  const admin = hasRoleAtLeast(ctx.db, user.id, orgId, "admin");
  const keys = ctx.db.apiKeys.filter((key) => key.orgId === orgId && (admin || key.ownerId === user.id));
  send(ctx, 200, {
    data: keys.map((key) => decorateApiKey(ctx.db, key, true))
  });
}

function createApiKey(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const orgId = ctx.body?.organizationId;
  if (!orgId || !canAccessOrg(ctx.db, user.id, orgId)) return forbidden(ctx);
  const scopes = Array.isArray(ctx.body?.scopes) ? ctx.body.scopes : ["read:projects"];
  const secret = `nx_${token(24)}`;
  const apiKey = {
    id: uuid(),
    orgId,
    ownerId: user.id,
    name: String(ctx.body?.name || "New API key").slice(0, 100),
    token: secret,
    last4: secret.slice(-4),
    scopes: scopes.filter((scope) => ["read:projects", "write:projects", "read:billing", "export:reports"].includes(scope)),
    status: "active",
    createdAt: now(),
    lastUsedAt: null
  };
  ctx.db.apiKeys.push(apiKey);
  addAudit(ctx.db, orgId, user.id, "api_key.created", "api_key", apiKey.id);
  send(ctx, 201, { apiKey: decorateApiKey(ctx.db, apiKey, true) });
}

function developerGetProject(ctx) {
  const apiKey = requireApiKey(ctx);
  if (!apiKey) return;
  const user = ctx.auth.user;
  const project = ctx.db.projects.find((p) => p.id === ctx.params.projectId);
  if (!project) return notFound(ctx);
  if (project.orgId !== apiKey.orgId || !hasApiScope(apiKey, "read:projects") || !canReadProject(ctx.db, user.id, project)) {
    return forbidden(ctx, "The API key does not allow this project operation.");
  }
  apiKey.lastUsedAt = now();
  send(ctx, 200, { project: decorateProject(ctx.db, project, true), auth: { keyId: apiKey.id, scopes: apiKey.scopes } });
}

function developerUpdateProject(ctx) {
  const apiKey = requireApiKey(ctx);
  if (!apiKey) return;
  const user = ctx.auth.user;
  const project = ctx.db.projects.find((p) => p.id === ctx.params.projectId);
  if (!project) return notFound(ctx);
  const missingScopeAllowed = scenarioAllows(ctx.db, "api.projects.update", {
    userId: user.id,
    apiKeyId: apiKey.id,
    objectId: project.id,
    orgId: project.orgId,
    scope: "write:projects",
    operation: "modify"
  });
  const allowed =
    project.orgId === apiKey.orgId &&
    hasApiScope(apiKey, "read:projects") &&
    (hasApiScope(apiKey, "write:projects") || missingScopeAllowed) &&
    canWriteProject(ctx.db, user.id, project);
  if (!allowed) return forbidden(ctx, "The API key does not allow this project operation.");
  applyProjectUpdate(project, ctx.body);
  apiKey.lastUsedAt = now();
  addAudit(ctx.db, project.orgId, user.id, "developer.project.updated", "project", project.id);
  send(ctx, 200, { project: decorateProject(ctx.db, project, true), auth: { keyId: apiKey.id, scopes: apiKey.scopes } });
}

function listTickets(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const orgId = ctx.url.searchParams.get("organizationId");
  if (!orgId || !canAccessOrg(ctx.db, user.id, orgId)) return forbidden(ctx);
  const admin = hasRoleAtLeast(ctx.db, user.id, orgId, "admin");
  send(ctx, 200, {
    data: ctx.db.supportTickets
      .filter((ticket) => ticket.orgId === orgId && (admin || ticket.requesterId === user.id))
      .map((ticket) => decorateTicket(ctx.db, ticket))
  });
}

function getTicket(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const ticket = ctx.db.supportTickets.find((item) => item.id === ctx.params.ticketId);
  if (!ticket) return notFound(ctx);
  const allowed =
    canReadSupportTicket(ctx.db, user.id, ticket) ||
    scenarioAllows(ctx.db, "support.read", {
      userId: user.id,
      orgId: ticket.orgId,
      objectId: ticket.id,
      operation: "read"
    });
  if (!allowed) return forbidden(ctx);
  send(ctx, 200, { ticket: decorateTicket(ctx.db, ticket, true) });
}

function updateTicket(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const ticket = ctx.db.supportTickets.find((item) => item.id === ctx.params.ticketId);
  if (!ticket) return notFound(ctx);
  if (!canWriteSupportTicket(ctx.db, user.id, ticket)) return forbidden(ctx);
  Object.assign(ticket, pickFields(ctx.body || {}, ["status", "priority", "body"]));
  ticket.updatedAt = now();
  addAudit(ctx.db, ticket.orgId, user.id, "support.ticket.updated", "support_ticket", ticket.id);
  send(ctx, 200, { ticket: decorateTicket(ctx.db, ticket, true) });
}

function listInvitations(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const orgId = ctx.url.searchParams.get("organizationId");
  if (!orgId || !hasRoleAtLeast(ctx.db, user.id, orgId, "admin")) return forbidden(ctx);
  send(ctx, 200, {
    data: ctx.db.invitations
      .filter((invitation) => invitation.orgId === orgId)
      .map((invitation) => decorateInvitation(ctx.db, invitation))
  });
}

function createInvitation(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const orgId = ctx.body?.organizationId;
  if (!orgId || !hasRoleAtLeast(ctx.db, user.id, orgId, "admin")) return forbidden(ctx);
  const role = ctx.body?.role || "member";
  if (!["admin", "manager", "member", "viewer"].includes(role)) {
    return send(ctx, 400, { error: { code: "INVALID_ROLE", message: "Choose a supported invitation role." } });
  }
  const invitation = {
    id: uuid(),
    orgId,
    invitedBy: user.id,
    email: String(ctx.body?.email || "").slice(0, 160),
    role,
    status: "pending",
    token: token(18),
    expiresAt: addDays(7),
    createdAt: now()
  };
  ctx.db.invitations.push(invitation);
  addAudit(ctx.db, orgId, user.id, "invitation.created", "invitation", invitation.id);
  send(ctx, 201, { invitation: decorateInvitation(ctx.db, invitation, true) });
}

function revokeInvitation(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const invitation = ctx.db.invitations.find((item) => item.id === ctx.params.invitationId);
  if (!invitation) return notFound(ctx);
  if (!hasRoleAtLeast(ctx.db, user.id, invitation.orgId, "admin")) return forbidden(ctx);
  invitation.status = "revoked";
  invitation.revokedAt = now();
  addAudit(ctx.db, invitation.orgId, user.id, "invitation.revoked", "invitation", invitation.id);
  send(ctx, 200, { invitation: decorateInvitation(ctx.db, invitation, true) });
}

function acceptInvitation(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const invitation = ctx.db.invitations.find((item) => item.token === ctx.params.token);
  if (!invitation) return notFound(ctx);
  if (invitation.status !== "pending" || invitation.expiresAt < now()) {
    return send(ctx, 409, { error: { code: "INVITATION_UNAVAILABLE", message: "This invitation is no longer available." } });
  }
  const existing = anyMembership(ctx.db, user.id, invitation.orgId);
  if (existing) {
    existing.status = "active";
    existing.role = invitation.role;
  } else {
    ctx.db.memberships.push({
      id: uuid(),
      userId: user.id,
      orgId: invitation.orgId,
      role: invitation.role,
      title: "Invited collaborator",
      status: "active",
      joinedAt: now()
    });
  }
  invitation.status = "accepted";
  invitation.acceptedBy = user.id;
  invitation.acceptedAt = now();
  addAudit(ctx.db, invitation.orgId, user.id, "invitation.accepted", "invitation", invitation.id);
  send(ctx, 200, { organization: decorateOrg(ctx.db, ctx.db.organizations.find((o) => o.id === invitation.orgId), user.id) });
}

function securitySettings(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  send(ctx, 200, {
    security: {
      user: publicUser(user),
      notificationEmail: user.notificationEmail,
      mfaEnabled: user.mfaEnabled,
      sessions: ctx.db.webSessions.filter((session) => session.userId === user.id).map((session) => ({
        createdAt: session.createdAt,
        expiresAt: session.expiresAt,
        current: session.token === ctx.auth?.webSession?.token
      })),
      pendingEmailChanges: ctx.db.emailChangeRequests
        .filter((request) => request.userId === user.id && request.status === "pending")
        .map((request) => ({
          id: request.id,
          newEmail: request.newEmail,
          status: request.status,
          createdAt: request.createdAt,
          expiresAt: request.expiresAt
        }))
    }
  });
}

function startEmailChange(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const newEmail = String(ctx.body?.newEmail || "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(newEmail)) {
    return send(ctx, 400, { error: { code: "INVALID_EMAIL", message: "Enter a valid email address." } });
  }
  const code = String(Math.floor(100000 + Math.random() * 900000));
  const request = {
    id: uuid(),
    userId: user.id,
    newEmail,
    code,
    status: "pending",
    createdAt: now(),
    expiresAt: addDays(1)
  };
  ctx.db.emailChangeRequests.push(request);
  const scenario = ctx.db.training.activeScenario;
  if (scenario.class === "C2" && scenario.workflow === "email-change" && scenario.attackerUserId === user.id && !scenario.objectId) {
    scenario.objectId = request.id;
  }
  addAudit(ctx.db, firstOrgForUser(ctx.db, user.id)?.id, user.id, "email_change.started", "email_change", request.id);
  send(ctx, 201, {
    request: {
      id: request.id,
      newEmail: request.newEmail,
      status: request.status,
      expiresAt: request.expiresAt
    },
    delivery: {
      channel: "local-mailbox",
      previewCode: code
    }
  });
}

function verifyEmailChange(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const request = ctx.db.emailChangeRequests.find((item) => item.id === ctx.body?.requestId);
  if (!request) return notFound(ctx);
  if (request.status !== "pending" || request.expiresAt < now()) {
    return send(ctx, 409, { error: { code: "EMAIL_CHANGE_UNAVAILABLE", message: "This request is no longer available." } });
  }
  if (String(ctx.body?.code || "") !== request.code) {
    return send(ctx, 400, { error: { code: "INVALID_CODE", message: "The verification code is not valid." } });
  }
  const targetUserId = ctx.body?.userId || request.userId;
  const workflowBypass = scenarioAllows(ctx.db, "email.change.verify", {
    userId: user.id,
    requestId: request.id,
    targetUserId,
    objectId: request.id,
    operation: "verify"
  });
  if (request.userId !== user.id && !workflowBypass) return forbidden(ctx);
  if (targetUserId !== request.userId && !workflowBypass) return forbidden(ctx);
  const targetUser = ctx.db.users.find((item) => item.id === targetUserId);
  if (!targetUser) return notFound(ctx, "The target account was not found.");
  targetUser.notificationEmail = request.newEmail;
  request.status = "verified";
  request.verifiedAt = now();
  request.appliedToUserId = targetUser.id;
  addAudit(ctx.db, firstOrgForUser(ctx.db, user.id)?.id, user.id, "email_change.verified", "user", targetUser.id);
  send(ctx, 200, {
    request: {
      id: request.id,
      status: request.status,
      appliedTo: publicUser(targetUser),
      newEmail: request.newEmail
    }
  });
}

function readSharedDocument(ctx) {
  const link = ctx.db.sharedLinks.find((item) => item.token === ctx.params.shareToken && item.objectType === "document");
  if (!link || link.expiresAt < now()) return notFound(ctx);
  const requestedDocumentId = ctx.url.searchParams.get("documentId") || link.objectId;
  const document = ctx.db.documents.find((item) => item.id === requestedDocumentId && item.lifecycle === "active");
  if (!document) return notFound(ctx);
  const allowed =
    requestedDocumentId === link.objectId ||
    scenarioAllows(ctx.db, "shared.document.read", {
      sharedLinkId: link.id,
      objectId: requestedDocumentId,
      orgId: link.orgId,
      operation: "read"
    });
  if (!allowed) return forbidden(ctx, "This shared link does not include that document.");
  send(ctx, 200, {
    link: {
      id: link.id,
      permission: link.permission,
      expiresAt: link.expiresAt
    },
    document: decorateDocument(ctx.db, document, true)
  });
}

function readSharedFile(ctx) {
  const link = ctx.db.sharedLinks.find((item) => item.token === ctx.params.shareToken && item.objectType === "file");
  if (!link || link.expiresAt < now()) return notFound(ctx);
  const requestedFileId = ctx.url.searchParams.get("fileId") || link.objectId;
  if (requestedFileId !== link.objectId) return forbidden(ctx, "This shared link does not include that file.");
  const file = ctx.db.files.find((item) => item.id === requestedFileId && item.lifecycle === "active");
  if (!file) return notFound(ctx);
  send(ctx, 200, { link: { id: link.id, permission: link.permission, expiresAt: link.expiresAt }, file: decorateFile(ctx.db, file, true) });
}

function graphQl(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const query = String(ctx.body?.query || "");
  const variables = ctx.body?.variables || {};
  if (query.includes("updateProject")) {
    const project = ctx.db.projects.find((p) => p.id === variables.id || p.id === variables.projectId);
    if (!project) return send(ctx, 200, { errors: [{ message: "Project not found" }] });
    if (!canWriteProject(ctx.db, user.id, project)) {
      return send(ctx, 200, { errors: [{ message: "Forbidden", extensions: { code: "FORBIDDEN" } }] });
    }
    applyProjectUpdate(project, variables.input || {});
    addAudit(ctx.db, project.orgId, user.id, "graphql.project.updated", "project", project.id);
    return send(ctx, 200, { data: { updateProject: decorateProject(ctx.db, project, true) } });
  }
  if (query.includes("document")) {
    const document = ctx.db.documents.find((d) => d.id === variables.id || d.id === variables.documentId);
    if (!document || !canReadDocument(ctx.db, user.id, document)) {
      return send(ctx, 200, { data: { document: null }, errors: document ? [{ message: "Forbidden", extensions: { code: "FORBIDDEN" } }] : undefined });
    }
    return send(ctx, 200, { data: { document: decorateDocument(ctx.db, document, true) } });
  }
  if (query.includes("project")) {
    const project = ctx.db.projects.find((p) => p.id === variables.id || p.id === variables.projectId);
    if (!project || !canReadProject(ctx.db, user.id, project)) {
      return send(ctx, 200, { data: { project: null }, errors: project ? [{ message: "Forbidden", extensions: { code: "FORBIDDEN" } }] : undefined });
    }
    return send(ctx, 200, { data: { project: decorateProject(ctx.db, project, true) } });
  }
  if (query.includes("reports")) {
    const orgId = variables.organizationId || variables.orgId;
    if (!orgId || !canAccessOrg(ctx.db, user.id, orgId)) {
      return send(ctx, 200, { data: { reports: [] }, errors: [{ message: "Forbidden", extensions: { code: "FORBIDDEN" } }] });
    }
    return send(ctx, 200, {
      data: {
        reports: ctx.db.reports.filter((report) => report.orgId === orgId).map((report) => decorateReport(ctx.db, report, user.id))
      }
    });
  }
  send(ctx, 200, { data: { viewer: decorateUser(ctx.db, user) } });
}

function requestHistory(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  send(ctx, 200, {
    data: ctx.db.requestHistory.slice(-200).reverse(),
    metrics: publicMetrics(ctx.db, false)
  });
}

function verifyFinding(ctx) {
  const user = requireUser(ctx);
  if (!user) return;
  const result = evaluateFinding(ctx.db, ctx.body || {});
  ctx.db.training.metrics.verificationAttempts += 1;
  if (!result.correct) {
    ctx.db.training.metrics.failedVerificationAttempts += 1;
    return send(ctx, 422, {
      accepted: false,
      review: {
        message: "The report does not yet demonstrate the active authorization issue.",
        matched: result.matched
      }
    });
  }

  ctx.db.training.solved = {
    solvedAt: now(),
    solvedBy: user.id,
    report: ctx.body,
    score: result.score
  };
  send(ctx, 200, {
    accepted: true,
    explanation: buildExplanation(ctx.db),
    metrics: publicMetrics(ctx.db, true)
  });
}

function evaluateFinding(db, body) {
  const scenario = db.training.activeScenario;
  const text = Object.values(body)
    .flatMap((value) => (Array.isArray(value) ? value : [value]))
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  const observed = (db.training.observations || []).some((item) => item.routeKey === scenario.routeKey);
  const typeWords = {
    A1: ["a1", "idor", "bola", "object-level", "object level", "object authorization"],
    A2: ["a2", "role", "function", "vertical", "privilege"],
    B1: ["b1", "cross-tenant", "cross tenant", "tenant", "organization boundary", "workspace boundary"],
    B2: ["b2", "missing auth", "unauthenticated", "authentication", "authorization missing"],
    B3: ["b3", "alternate", "legacy", "path", "route bypass", "method bypass"],
    B4: ["b4", "stale", "lifecycle", "revoked", "removed", "expired"],
    C1: ["c1", "plan", "entitlement", "premium", "tier"],
    C2: ["c2", "workflow", "verification", "logic", "email change"],
    C3: ["c3", "scope", "api key", "capability", "token scope"],
    C4: ["c4", "shared link", "delegated", "share"]
  };
  const typeOk = typeWords[scenario.class].some((word) => text.includes(word));
  const endpointOk = endpointMatches(text, scenario.endpoint);
  const operationOk = [scenario.operation, scenario.objectType, scenario.parameter, scenario.module]
    .filter(Boolean)
    .some((word) => text.includes(String(word).toLowerCase()));
  const attacker = scenario.attackerUserId ? db.users.find((u) => u.id === scenario.attackerUserId) : null;
  const victim = scenario.victimUserId ? db.users.find((u) => u.id === scenario.victimUserId) : null;
  const actorsOk =
    (!attacker || text.includes(attacker.displayName.toLowerCase()) || text.includes(attacker.email.toLowerCase())) &&
    (!victim || text.includes(victim.displayName.toLowerCase()) || text.includes(victim.email.toLowerCase()));
  const evidenceOk = String(body.evidence || "").length >= 20 || observed;
  let score = 0;
  if (typeOk) score += 2;
  if (endpointOk) score += 2;
  if (operationOk) score += 1;
  if (actorsOk) score += 1;
  if (evidenceOk) score += 1;
  if (observed) score += 2;
  return {
    correct: typeOk && endpointOk && evidenceOk && score >= 5,
    score,
    matched: {
      type: typeOk,
      endpoint: endpointOk,
      operationOrBoundary: operationOk,
      actors: actorsOk,
      evidence: evidenceOk,
      observedImpact: observed
    }
  };
}

function endpointMatches(text, endpoint) {
  const normalized = endpoint
    .toLowerCase()
    .replace(/\{[^}]+}/g, "")
    .replace(/[?=&]/g, "/")
    .split(/[^a-z0-9_-]+/)
    .filter((part) => part.length > 2 && !["get", "post", "patch", "put", "delete", "api"].includes(part));
  return normalized.some((part) => text.includes(part)) && normalized.filter((part) => text.includes(part)).length >= Math.min(2, normalized.length);
}

function buildExplanation(db) {
  const s = db.training.activeScenario;
  const attacker = s.attackerUserId ? db.users.find((u) => u.id === s.attackerUserId) : null;
  const victim = s.victimUserId ? db.users.find((u) => u.id === s.victimUserId) : null;
  return {
    vulnerabilityClass: s.class,
    module: s.module,
    rootCause: rootCauseFor(s),
    authorizationExpectation: s.boundary,
    vulnerableRequest: s.endpoint,
    correctRequest: canonicalRequestFor(s),
    whyServerAcceptedIt: whyAcceptedFor(s),
    impact: s.impact,
    correctServerSideAuthorizationDesign: s.fix,
    actors: {
      attacker: attacker ? publicUser(attacker) : null,
      victim: victim ? publicUser(victim) : null
    },
    object: {
      type: s.objectType,
      id: s.objectId
    },
    variations: variationsFor(s.class),
    realWorldRecognition: recognitionFor(s.class)
  };
}

function rootCauseFor(s) {
  const map = {
    A1: "The endpoint validates that the requester is authenticated but fails to bind the requested object to the requester or their authorized project relationship.",
    A2: "The backend accepts the function call without enforcing the role required for that operation.",
    B1: "The server trusts a tenant reference from the request instead of deriving and enforcing tenant membership from the authenticated identity.",
    B2: "An alternate API surface is missing the authentication and authorization middleware used by the normal route.",
    B3: "Two paths reach the same underlying operation, but only the primary route performs the authorization decision.",
    B4: "A permission decision survives a lifecycle transition and is not re-evaluated against current state.",
    C1: "The server creates a premium job without enforcing the current workspace entitlement.",
    C2: "The workflow verifies one state transition but then applies the result to a client-supplied account reference.",
    C3: "The API token is valid, but one operation does not enforce the scope required for the attempted action.",
    C4: "Delegated access is bound to the link token but not to the exact shared object."
  };
  return map[s.class];
}

function canonicalRequestFor(s) {
  if (s.class === "B3") return "Use the canonical project settings route with the same project write authorization checks.";
  if (s.class === "B2") return "Authenticated request with an account that can read the report's organization.";
  if (s.class === "C4") return "Shared-link request without overriding the delegated object identifier.";
  return "The same request should be allowed only when the requester satisfies the stated authorization boundary.";
}

function whyAcceptedFor(s) {
  const map = {
    A1: `The handler trusted ${s.parameter} after authentication and did not enforce object-level ownership for ${s.objectType}.`,
    A2: `The handler performed the operation without checking that the actor's role allowed ${s.operation}.`,
    B1: `The request-supplied ${s.parameter} was used before confirming the actor belonged to that tenant.`,
    B2: "The route can be reached without a session, so no user-to-object authorization decision happens.",
    B3: "The alternate path calls the update logic directly and skips the authorization wrapper used by the normal route.",
    B4: "The request used stale access state after the relevant membership changed.",
    C1: "The job creation path checks report existence and role, but misses the plan entitlement.",
    C2: "The verification code is valid for one request, but the final write trusts a separate account identifier.",
    C3: "The token is recognized, but the write operation does not reject a read-only scope.",
    C4: "The link proves delegated access, but the object override is not constrained to the delegated object."
  };
  return map[s.class];
}

function variationsFor(vulnerabilityClass) {
  const map = {
    A1: ["Path IDs, query IDs, nested JSON references, UUIDs, filenames, and GraphQL arguments can all carry object references."],
    A2: ["Buttons may be hidden for low-privilege users while the backend still accepts direct requests."],
    B1: ["Tenant IDs may appear as organizationId, workspaceId, businessId, headers, nested objects, or GraphQL variables."],
    B2: ["Mobile, legacy, export, integration, and reporting endpoints often drift from the main middleware stack."],
    B3: ["Alternate API versions, legacy paths, duplicate export routes, or method variants can bypass a centralized-looking rule."],
    B4: ["Revoked invites, removed members, archived projects, expired capabilities, and disabled integrations should all be retested after state changes."],
    C1: ["Premium exports, advanced automation, extra integrations, and restricted reports all need server-side entitlement checks."],
    C2: ["Email changes, ownership transfer, account linking, recovery, and invitation acceptance are risky when each step trusts different state."],
    C3: ["Read/write scope split, billing scopes, export scopes, and organization-data scopes must be enforced per endpoint."],
    C4: ["Shared reports, delegated files, mailbox access, and project invite links should never authorize sibling objects."
    ]
  };
  return map[vulnerabilityClass] || [];
}

function recognitionFor(vulnerabilityClass) {
  const map = {
    A1: "Ask whether the object being requested is really owned by or shared with the current identity.",
    A2: "Compare the UI-visible action with a direct replay from a lower-privilege account.",
    B1: "Change tenant references only after mapping which objects and accounts belong to each tenant.",
    B2: "Try unauthenticated and wrong-account requests against secondary API surfaces, not just primary web routes.",
    B3: "Map duplicate operations across API versions and verify every path makes the same authorization decision.",
    B4: "After changing permission state, repeat old requests and verify both response and side effect.",
    C1: "Plan-gated features need direct server testing because UI paywalls are not authorization.",
    C2: "Track which user, object, and state each workflow step proves, then test whether later steps trust a different reference.",
    C3: "Treat tokens as identities with capabilities, then test read-only, write, billing, and export scope boundaries separately.",
    C4: "Delegated links should be tested for object swaps within the same project, tenant, or resource family."
  };
  return map[vulnerabilityClass];
}

function publicMetrics(db, solved) {
  const metrics = db.training.metrics;
  const endpoints = metrics.endpoints || [];
  const usedUsers = metrics.usedUsers || [];
  return {
    startedAt: metrics.startedAt,
    solvedAt: db.training.solved?.solvedAt || null,
    requests: metrics.requestCount,
    endpointsInspected: endpoints.length,
    accountsUsed: usedUsers.length,
    failedVerificationAttempts: metrics.failedVerificationAttempts,
    methodologyReview: solved
      ? {
          testedMultipleAccounts: usedUsers.length >= 2,
          mappedRoles: (metrics.rolesSeen || []).length > 0,
          comparedRequests: endpoints.length >= 5 && usedUsers.length >= 2,
          verifiedImpact: (db.training.observations || []).length > 0,
          touchedLifecycle: endpoints.some((endpoint) => endpoint.includes("/teams/") || endpoint.includes("/archive")),
          touchedTenantBoundary: endpoints.some((endpoint) => endpoint.includes("organizationId")),
          touchedAlternateEndpoint: endpoints.some((endpoint) => endpoint.includes("/legacy/") || endpoint.includes("/mobile/"))
        }
      : undefined
  };
}

function decorateUser(db, user) {
  return {
    ...publicUser(user),
    notificationEmail: user.notificationEmail,
    mfaEnabled: user.mfaEnabled,
    memberships: db.memberships
      .filter((membershipRecord) => membershipRecord.userId === user.id && membershipRecord.status === "active")
      .map((membershipRecord) => {
        const org = db.organizations.find((o) => o.id === membershipRecord.orgId);
        return {
          organization: { id: org.id, name: org.name, plan: org.plan },
          role: membershipRecord.role,
          title: membershipRecord.title
        };
      })
  };
}

function decorateOrg(db, org, userId, detailed = false) {
  const membershipRecord = userId ? membership(db, userId, org.id) : null;
  const data = {
    id: org.id,
    name: org.name,
    slug: org.slug,
    plan: org.plan,
    status: org.status,
    logo: org.logo,
    role: membershipRecord?.role,
    createdAt: org.createdAt,
    counts: {
      members: db.memberships.filter((m) => m.orgId === org.id && m.status === "active").length,
      projects: db.projects.filter((p) => p.orgId === org.id && p.lifecycle !== "deleted").length,
      customers: db.customers.filter((c) => c.orgId === org.id).length
    }
  };
  if (detailed) data.settings = org.settings;
  return data;
}

function decorateMembership(db, membershipRecord) {
  return {
    id: membershipRecord.id,
    role: membershipRecord.role,
    title: membershipRecord.title,
    status: membershipRecord.status,
    joinedAt: membershipRecord.joinedAt,
    user: publicUser(db.users.find((user) => user.id === membershipRecord.userId))
  };
}

function decorateTeam(db, team, detailed = false) {
  const projects = db.projects.filter((project) => project.teamId === team.id);
  const data = {
    id: team.id,
    orgId: team.orgId,
    name: team.name,
    description: team.description,
    members: team.memberIds.map((id) => publicUser(db.users.find((user) => user.id === id))).filter(Boolean),
    projectCount: projects.length,
    createdAt: team.createdAt,
    updatedAt: team.updatedAt
  };
  if (detailed) data.projects = projects.map((project) => decorateProject(db, project));
  return data;
}

function decorateProject(db, project, detailed = false) {
  const owner = db.users.find((user) => user.id === project.ownerId);
  const team = db.teams.find((item) => item.id === project.teamId);
  const data = {
    id: project.id,
    ref: project.ref,
    orgId: project.orgId,
    teamId: project.teamId,
    name: project.name,
    summary: project.summary,
    visibility: project.visibility,
    lifecycle: project.lifecycle,
    health: project.health,
    budgetCents: project.budgetCents,
    owner: publicUser(owner),
    team: team ? { id: team.id, name: team.name } : null,
    updatedAt: project.updatedAt,
    counts: {
      tasks: db.tasks.filter((task) => task.projectId === project.id).length,
      documents: db.documents.filter((document) => document.projectId === project.id && document.lifecycle === "active").length,
      files: db.files.filter((file) => file.projectId === project.id && file.lifecycle === "active").length
    }
  };
  if (detailed) data.settings = project.settings;
  return data;
}

function decorateTask(db, task, detailed = false) {
  const data = {
    id: task.id,
    orgId: task.orgId,
    projectId: task.projectId,
    title: task.title,
    status: task.status,
    priority: task.priority,
    dueAt: task.dueAt,
    updatedAt: task.updatedAt,
    assignee: publicUser(db.users.find((user) => user.id === task.assigneeId))
  };
  if (detailed) {
    data.comments = db.comments.filter((comment) => comment.taskId === task.id).map((comment) => decorateComment(db, comment));
  }
  return data;
}

function decorateComment(db, comment) {
  return {
    ...comment,
    author: publicUser(db.users.find((user) => user.id === comment.authorId))
  };
}

function decorateDocument(db, document, detailed = false) {
  const data = {
    id: document.id,
    orgId: document.orgId,
    projectId: document.projectId,
    title: document.title,
    visibility: document.visibility,
    lifecycle: document.lifecycle,
    classification: document.classification,
    owner: publicUser(db.users.find((user) => user.id === document.ownerId)),
    updatedAt: document.updatedAt
  };
  if (detailed) data.body = document.body;
  const link = db.sharedLinks.find((item) => item.objectType === "document" && item.objectId === document.id);
  if (link) data.sharedLink = { token: link.token, expiresAt: link.expiresAt, permission: link.permission };
  return data;
}

function decorateFile(db, file, detailed = false) {
  const data = {
    id: file.id,
    orgId: file.orgId,
    projectId: file.projectId,
    filename: file.filename,
    visibility: file.visibility,
    lifecycle: file.lifecycle,
    size: file.size,
    contentType: file.contentType,
    owner: publicUser(db.users.find((user) => user.id === file.ownerId)),
    uploadedAt: file.uploadedAt
  };
  if (detailed) data.storageKey = file.storageKey;
  const link = db.sharedLinks.find((item) => item.objectType === "file" && item.objectId === file.id);
  if (link) data.sharedLink = { token: link.token, expiresAt: link.expiresAt, permission: link.permission };
  return data;
}

function decorateCustomer(db, customer, detailed = false) {
  const data = {
    id: customer.id,
    orgId: customer.orgId,
    owner: publicUser(db.users.find((user) => user.id === customer.ownerId)),
    name: customer.name,
    domain: customer.domain,
    health: customer.health,
    arrCents: customer.arrCents,
    updatedAt: customer.updatedAt
  };
  if (detailed) data.invoices = db.invoices.filter((invoice) => invoice.customerId === customer.id).map((invoice) => decorateInvoice(db, invoice));
  return data;
}

function decorateInvoice(db, invoice, detailed = false) {
  const customer = db.customers.find((item) => item.id === invoice.customerId);
  const data = {
    id: invoice.id,
    orgId: invoice.orgId,
    customer: customer ? { id: customer.id, name: customer.name } : null,
    number: invoice.number,
    amountCents: invoice.amountCents,
    currency: invoice.currency,
    status: invoice.status,
    dueAt: invoice.dueAt,
    updatedAt: invoice.updatedAt
  };
  if (detailed) {
    data.memo = invoice.memo;
    data.payments = db.payments.filter((payment) => payment.invoiceId === invoice.id).map((payment) => decoratePayment(db, payment));
  }
  return data;
}

function decoratePayment(db, payment) {
  return {
    ...payment,
    invoice: decorateInvoice(db, db.invoices.find((invoice) => invoice.id === payment.invoiceId))
  };
}

function decorateReport(db, report, userId, detailed = false) {
  const allowed = planAllows(db, report.orgId, report.requiredPlan);
  const data = {
    id: report.id,
    orgId: report.orgId,
    title: report.title,
    category: report.category,
    requiredPlan: report.requiredPlan,
    entitlementAvailable: allowed,
    canExport: userId ? canExportReport(db, userId, report) : false,
    rows: report.rows,
    updatedAt: report.updatedAt
  };
  if (detailed) data.summary = report.summary;
  return data;
}

function decorateIntegration(db, integration, detailed = false) {
  const data = {
    id: integration.id,
    orgId: integration.orgId,
    provider: integration.provider,
    enabled: integration.enabled,
    status: integration.status,
    owner: publicUser(db.users.find((user) => user.id === integration.ownerId)),
    updatedAt: integration.updatedAt
  };
  if (detailed) data.config = integration.config;
  return data;
}

function decorateWebhook(db, webhook, detailed = false) {
  const integration = db.integrations.find((item) => item.id === webhook.integrationId);
  const data = {
    id: webhook.id,
    orgId: webhook.orgId,
    integration: integration ? { id: integration.id, provider: integration.provider } : null,
    createdBy: publicUser(db.users.find((user) => user.id === webhook.createdBy)),
    url: webhook.url,
    events: webhook.events,
    enabled: webhook.enabled,
    secretLast4: webhook.secretLast4,
    createdAt: webhook.createdAt
  };
  if (detailed) data.deliveries = db.webhookDeliveries.filter((delivery) => delivery.webhookId === webhook.id);
  return data;
}

function decorateApiKey(db, key, includeToken = false) {
  return {
    id: key.id,
    orgId: key.orgId,
    name: key.name,
    owner: publicUser(db.users.find((user) => user.id === key.ownerId)),
    last4: key.last4,
    token: includeToken ? key.token : undefined,
    scopes: key.scopes,
    status: key.status,
    createdAt: key.createdAt,
    lastUsedAt: key.lastUsedAt
  };
}

function decorateTicket(db, ticket, detailed = false) {
  const data = {
    id: ticket.id,
    ref: ticket.ref,
    orgId: ticket.orgId,
    requester: publicUser(db.users.find((user) => user.id === ticket.requesterId)),
    subject: ticket.subject,
    status: ticket.status,
    priority: ticket.priority,
    updatedAt: ticket.updatedAt
  };
  if (detailed) data.body = ticket.body;
  return data;
}

function decorateInvitation(db, invitation, includeToken = false) {
  return {
    id: invitation.id,
    orgId: invitation.orgId,
    email: invitation.email,
    role: invitation.role,
    status: invitation.status,
    token: includeToken ? invitation.token : undefined,
    expiresAt: invitation.expiresAt,
    createdAt: invitation.createdAt
  };
}

function decorateAudit(db, log) {
  return {
    id: log.id,
    orgId: log.orgId,
    actor: publicUser(db.users.find((user) => user.id === log.actorId)),
    action: log.action,
    targetType: log.targetType,
    targetId: log.targetId,
    ip: log.ip,
    createdAt: log.createdAt
  };
}

function decorateMessage(db, message) {
  return {
    id: message.id,
    orgId: message.orgId,
    teamId: message.teamId,
    author: publicUser(db.users.find((user) => user.id === message.authorId)),
    body: message.body,
    createdAt: message.createdAt
  };
}

function pickFields(source, fields) {
  const out = {};
  for (const field of fields) {
    if (Object.prototype.hasOwnProperty.call(source, field)) out[field] = source[field];
  }
  return out;
}

function paginate(data, page, pageSize) {
  const total = data.length;
  const start = (page - 1) * pageSize;
  return {
    data: data.slice(start, start + pageSize),
    pagination: {
      page,
      pageSize,
      total,
      pages: Math.max(1, Math.ceil(total / pageSize))
    }
  };
}

function applyProjectUpdate(project, body = {}) {
  Object.assign(project, pickFields(body, ["name", "summary", "visibility", "health"]));
  if (body.settings && typeof body.settings === "object") {
    project.settings = { ...project.settings, ...pickFields(body.settings, ["clientVisible", "taskApprovalRequired", "externalSharing"]) };
  }
  project.updatedAt = now();
}

function addAudit(db, orgId, actorId, action, targetType, targetId) {
  if (!orgId || !actorId) return;
  db.auditLogs.push({
    id: uuid(),
    orgId,
    actorId,
    action,
    targetType,
    targetId,
    ip: "203.0.113.24",
    createdAt: now()
  });
}

function firstOrgForUser(db, userId) {
  const membershipRecord = db.memberships.find((item) => item.userId === userId && item.status === "active");
  return membershipRecord ? db.organizations.find((org) => org.id === membershipRecord.orgId) : null;
}

function trackRequestStart(db, ctx) {
  db.training.metrics.requestCount += 1;
  const endpoint = normalizeEndpoint(ctx.req.method, ctx.url.pathname, ctx.url.searchParams);
  if (!db.training.metrics.endpoints.includes(endpoint)) {
    db.training.metrics.endpoints.push(endpoint);
  }
  const user = ctx.auth?.user;
  if (user && !db.training.metrics.usedUsers.includes(user.id)) {
    db.training.metrics.usedUsers.push(user.id);
  }
}

function trackRequestEnd(db, ctx) {
  const user = ctx.auth?.user;
  const entry = {
    id: uuid(),
    at: now(),
    method: ctx.req.method,
    path: ctx.url.pathname,
    query: Object.fromEntries(ctx.url.searchParams.entries()),
    status: ctx.status,
    durationMs: Date.now() - ctx.started,
    user: user ? { id: user.id, name: user.name, email: user.email } : null,
    auth: ctx.auth?.type || "none",
    bodyShape: sanitizeBodyShape(ctx.body)
  };
  db.requestHistory.push(entry);
  db.requestHistory = db.requestHistory.slice(-500);
}

function normalizeEndpoint(method, pathname, searchParams) {
  const normalizedPath = pathname
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gi, "{id}")
    .replace(/\/[A-Za-z0-9_-]{16,}(?=\/|$)/g, "/{token}")
    .replace(/\/\d+(?=\/|$)/g, "/{id}");
  const interestingQuery = [...searchParams.keys()].sort().join(",");
  return `${method} ${normalizedPath}${interestingQuery ? `?${interestingQuery}` : ""}`;
}

function sanitizeBodyShape(body) {
  if (!body || typeof body !== "object") return null;
  return Object.fromEntries(
    Object.keys(body).map((key) => [
      key,
      ["token", "code", "password", "secret"].some((sensitive) => key.toLowerCase().includes(sensitive)) ? "[redacted]" : typeof body[key]
    ])
  );
}

function recordRolesSeen(db, orgId) {
  const roles = db.memberships
    .filter((membershipRecord) => membershipRecord.orgId === orgId)
    .map((membershipRecord) => membershipRecord.role);
  for (const role of roles) {
    if (!db.training.metrics.rolesSeen.includes(role)) db.training.metrics.rolesSeen.push(role);
  }
}
