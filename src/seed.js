import { addDays, addHours, createRng, maybe, now, pick, sample, slugify, token, uuid } from "./util.js";

const roleTitle = {
  owner: "Workspace owner",
  admin: "Operations administrator",
  manager: "Delivery manager",
  member: "Project contributor",
  viewer: "Read-only stakeholder"
};

const palettes = ["#2563eb", "#0f766e", "#b45309", "#be123c", "#6d28d9", "#047857", "#7c2d12", "#0369a1"];

export function createSession(options = {}) {
  const seed = options.seed || `${Date.now()}-${token(8)}`;
  const rng = createRng(seed);
  const db = createBaseData(rng, seed);
  const scenario = chooseScenario(db, rng, options);

  db.training = {
    sessionId: 10000 + Math.floor(rng() * 89999),
    seed,
    createdAt: now(),
    difficulty: scenario.difficulty,
    activeScenario: scenario,
    observations: [],
    solved: null,
    metrics: {
      startedAt: now(),
      requestCount: 0,
      endpoints: [],
      usedUsers: [],
      rolesSeen: [],
      failedVerificationAttempts: 0,
      verificationAttempts: 0,
      impactVerified: false
    }
  };

  db.webSessions = [];
  db.requestHistory = [];
  return db;
}

function createBaseData(rng, seed) {
  const companies = sample(
    rng,
    [
      "Northstar Systems",
      "LumaForge Studio",
      "Aster Retail Group",
      "Keystone Analytics",
      "Bluebird Logistics",
      "Vertex Health",
      "Tandem Finance",
      "HarborWorks"
    ],
    2
  );

  const orgA = makeOrg(companies[0], "Business", rng);
  const orgB = makeOrg(companies[1], "Free", rng);

  const names = [
    ["Alice", "Morgan", "Chief operating officer"],
    ["Bob", "Reed", "Revenue operations lead"],
    ["Charlie", "Khan", "Client delivery manager"],
    ["David", "Park", "Implementation specialist"],
    ["Eve", "Stone", "Finance observer"],
    ["Frank", "Hayes", "Founder"],
    ["Grace", "Lin", "Platform administrator"],
    ["Henry", "Diaz", "Product associate"]
  ];

  const users = names.map(([first, last, title], index) => ({
    id: uuid(),
    handle: first.toLowerCase(),
    name: `${first} ${last}`,
    displayName: first,
    email: `${first.toLowerCase()}.${last.toLowerCase()}@example.test`,
    title,
    avatar: `/assets/avatar-${index + 1}.svg`,
    color: palettes[index],
    status: "active",
    notificationEmail: `${first.toLowerCase()}.${last.toLowerCase()}@example.test`,
    mfaEnabled: index % 3 !== 0,
    createdAt: addDays(-240 + index)
  }));

  const byHandle = Object.fromEntries(users.map((u) => [u.handle, u]));

  const memberships = [
    makeMembership(byHandle.alice, orgA, "owner", rng),
    makeMembership(byHandle.bob, orgA, "admin", rng),
    makeMembership(byHandle.charlie, orgA, "manager", rng),
    makeMembership(byHandle.david, orgA, "member", rng),
    makeMembership(byHandle.eve, orgA, "viewer", rng),
    makeMembership(byHandle.frank, orgB, "owner", rng),
    makeMembership(byHandle.grace, orgB, "admin", rng),
    makeMembership(byHandle.henry, orgB, "member", rng)
  ];

  const teams = [
    makeTeam(orgA, "Launch Operations", [byHandle.alice, byHandle.bob, byHandle.charlie, byHandle.david]),
    makeTeam(orgA, "Finance Review", [byHandle.alice, byHandle.bob, byHandle.eve]),
    makeTeam(orgA, "Customer Integrations", [byHandle.charlie, byHandle.david]),
    makeTeam(orgB, "Market Expansion", [byHandle.frank, byHandle.grace, byHandle.henry]),
    makeTeam(orgB, "Billing Desk", [byHandle.frank, byHandle.grace])
  ];

  const projects = [
    makeProject(orgA, teams[0], byHandle.charlie, "Acme onboarding command center", "private", rng),
    makeProject(orgA, teams[1], byHandle.bob, "Q4 receivables reconciliation", "private", rng),
    makeProject(orgA, teams[2], byHandle.david, "Warehouse API rollout", "team", rng),
    makeProject(orgA, teams[0], byHandle.alice, "Executive launch dashboard", "organization", rng),
    makeProject(orgB, teams[3], byHandle.henry, "Partner portal pilot", "team", rng),
    makeProject(orgB, teams[4], byHandle.grace, "Cashflow controls refresh", "private", rng)
  ];

  const tasks = [];
  for (const project of projects) {
    const candidates = usersForOrg(memberships, users, project.orgId);
    const assignees = sample(rng, candidates, Math.min(3, candidates.length));
    tasks.push(
      makeTask(project, assignees[0], "Confirm access matrix", "open", rng),
      makeTask(project, assignees[1] || assignees[0], "Review external dependencies", "in_progress", rng),
      makeTask(project, assignees[2] || assignees[0], "Publish customer-ready notes", "blocked", rng)
    );
  }
  tasks.push(makeTask(projects[0], byHandle.charlie, "Approve customer access exception", "open", rng));

  const documents = [
    makeDocument(orgA, projects[0], byHandle.charlie, "Launch risk register", "private", rng),
    makeDocument(orgA, projects[0], byHandle.david, "Implementation checklist", "project", rng),
    makeDocument(orgA, projects[1], byHandle.bob, "Receivables escalation plan", "private", rng),
    makeDocument(orgA, projects[3], byHandle.alice, "Operating review summary", "project", rng),
    makeDocument(orgB, projects[4], byHandle.henry, "Partner requirements brief", "project", rng),
    makeDocument(orgB, projects[5], byHandle.grace, "Billing controls worksheet", "private", rng)
  ];

  const files = [
    makeFile(orgA, projects[0], byHandle.charlie, "launch-constraints.xlsx", "private", rng),
    makeFile(orgA, projects[0], byHandle.david, "vendor-contact-list.csv", "project", rng),
    makeFile(orgA, projects[1], byHandle.bob, "aging-report-september.pdf", "private", rng),
    makeFile(orgB, projects[4], byHandle.henry, "partner-import-template.csv", "project", rng),
    makeFile(orgB, projects[5], byHandle.grace, "bank-feed-sample.json", "private", rng)
  ];

  const comments = tasks.flatMap((task, idx) => {
    const project = projects.find((p) => p.id === task.projectId);
    const team = teams.find((t) => t.id === project.teamId);
    const author = users.find((u) => u.id === team.memberIds[idx % team.memberIds.length]);
    return [makeComment(project, task, author, rng)];
  });

  const customers = [
    makeCustomer(orgA, byHandle.charlie, "Acme Manufacturing", rng),
    makeCustomer(orgA, byHandle.bob, "Riverline Foods", rng),
    makeCustomer(orgB, byHandle.henry, "Solace Energy", rng),
    makeCustomer(orgB, byHandle.grace, "Meadow Robotics", rng)
  ];

  const invoices = [
    makeInvoice(orgA, customers[0], 1845000, "sent", rng),
    makeInvoice(orgA, customers[1], 721000, "draft", rng),
    makeInvoice(orgB, customers[2], 420000, "sent", rng),
    makeInvoice(orgB, customers[3], 265000, "overdue", rng)
  ];

  const payments = [
    makePayment(orgA, invoices[0], 925000, "partial", rng),
    makePayment(orgB, invoices[2], 420000, "posted", rng)
  ];

  const reports = [
    makeReport(orgA, "Customer health trend", "Business", "analytics", rng),
    makeReport(orgA, "Utilization by delivery lane", "Pro", "operations", rng),
    makeReport(orgB, "Expansion forecast", "Business", "analytics", rng),
    makeReport(orgB, "Collections variance", "Pro", "finance", rng)
  ];

  const integrations = [
    makeIntegration(orgA, "Slack", byHandle.bob, rng),
    makeIntegration(orgA, "Salesforce", byHandle.alice, rng),
    makeIntegration(orgB, "HubSpot", byHandle.grace, rng)
  ];

  const webhooks = [
    makeWebhook(orgA, integrations[0], byHandle.bob, rng),
    makeWebhook(orgA, integrations[1], byHandle.alice, rng),
    makeWebhook(orgB, integrations[2], byHandle.grace, rng)
  ];

  const apiKeys = [
    makeApiKey(orgA, byHandle.david, "Local project reader", ["read:projects"], rng),
    makeApiKey(orgA, byHandle.bob, "Operations automation", ["read:projects", "write:projects", "read:billing"], rng),
    makeApiKey(orgB, byHandle.henry, "Partner sync read key", ["read:projects"], rng),
    makeApiKey(orgB, byHandle.grace, "Billing service key", ["read:projects", "write:projects"], rng)
  ];

  const supportTickets = [
    makeTicket(orgA, byHandle.david, "Cannot attach CSV to rollout task", rng),
    makeTicket(orgA, byHandle.eve, "Need invoice export for finance review", rng),
    makeTicket(orgB, byHandle.henry, "Webhook delivery retries are delayed", rng)
  ];

  const invitations = [
    makeInvitation(orgA, byHandle.alice, "procurement-reviewer@example.test", "viewer", rng),
    makeInvitation(orgB, byHandle.frank, "contractor.ops@example.test", "member", rng)
  ];

  const sharedLinks = [
    makeSharedLink(orgA, documents[1], byHandle.david, rng),
    makeSharedLink(orgA, files[1], byHandle.david, rng),
    makeSharedLink(orgB, documents[4], byHandle.henry, rng)
  ];

  const messages = [
    makeMessage(orgA, teams[0], byHandle.alice, "Customer steering call moved to Thursday."),
    makeMessage(orgA, teams[2], byHandle.david, "Warehouse sandbox credentials rotated."),
    makeMessage(orgB, teams[3], byHandle.frank, "Partner pilot scope approved.")
  ];

  const calendarEvents = [
    makeEvent(orgA, "Launch readiness review", projects[0], addDays(2)),
    makeEvent(orgA, "Finance working session", projects[1], addDays(4)),
    makeEvent(orgB, "Partner import rehearsal", projects[4], addDays(3))
  ];

  const notifications = [
    makeNotification(byHandle.alice, orgA, "New integration health alert", "integration", integrations[0].id),
    makeNotification(byHandle.david, orgA, "You were mentioned in a task comment", "task", tasks[0].id),
    makeNotification(byHandle.eve, orgA, "Invoice export finished processing", "report", reports[0].id),
    makeNotification(byHandle.grace, orgB, "Webhook delivery recovered", "webhook", webhooks[2].id),
    makeNotification(byHandle.henry, orgB, "Partner portal pilot has a new task", "project", projects[4].id)
  ];

  const auditLogs = [
    makeAudit(orgA, byHandle.alice, "organization.updated", "organization", orgA.id),
    makeAudit(orgA, byHandle.bob, "webhook.created", "webhook", webhooks[0].id),
    makeAudit(orgA, byHandle.charlie, "document.updated", "document", documents[0].id),
    makeAudit(orgB, byHandle.grace, "integration.connected", "integration", integrations[2].id)
  ];

  return {
    schemaVersion: 1,
    seededAt: now(),
    seed,
    organizations: [orgA, orgB],
    users,
    memberships,
    teams,
    projects,
    tasks,
    comments,
    documents,
    files,
    customers,
    invoices,
    payments,
    reports,
    integrations,
    webhooks,
    apiKeys,
    supportTickets,
    invitations,
    sharedLinks,
    messages,
    calendarEvents,
    notifications,
    auditLogs,
    emailChangeRequests: [],
    ownershipTransfers: [],
    exportJobs: [],
    webhookDeliveries: webhooks.map((webhook) => ({
      id: uuid(),
      webhookId: webhook.id,
      orgId: webhook.orgId,
      status: maybe(rng, 0.7) ? "delivered" : "retrying",
      responseCode: maybe(rng, 0.8) ? 202 : 504,
      createdAt: addHours(-Math.floor(rng() * 72))
    }))
  };
}

function chooseScenario(db, rng, options) {
  const scenarios = buildScenarioCandidates(db, rng);
  let candidates = scenarios;
  if (options.forceClass) {
    candidates = candidates.filter((s) => s.class === options.forceClass);
  }
  if (options.forceRouteKey) {
    candidates = candidates.filter((s) => s.routeKey === options.forceRouteKey);
  }
  if (options.difficulty) {
    const exact = candidates.filter((s) => s.difficulty === Number(options.difficulty));
    candidates = exact.length ? exact : candidates.filter((s) => s.difficulty <= Number(options.difficulty));
  }
  if (!candidates.length) {
    throw new Error("No scenario candidates match the requested filters.");
  }
  const scenario = pick(rng, candidates);
  return {
    id: uuid(),
    publicId: token(8),
    activatedAt: now(),
    ...scenario
  };
}

function buildScenarioCandidates(db, rng) {
  const user = (handle) => db.users.find((u) => u.handle === handle);
  const orgA = db.organizations[0];
  const orgB = db.organizations[1];
  const alphaPrivateDoc = db.documents.find((d) => d.orgId === orgA.id && d.visibility === "private");
  const alphaPrivateFile = db.files.find((f) => f.orgId === orgA.id && f.visibility === "private");
  const alphaTicket = db.supportTickets.find((t) => t.requesterId === user("eve").id);
  const alphaTask = db.tasks.find((task) => {
    const project = db.projects.find((item) => item.id === task.projectId);
    return task.assigneeId === user("charlie").id && project?.ownerId !== user("david").id;
  });
  const alphaWebhook = db.webhooks.find((w) => w.orgId === orgA.id);
  const alphaIntegration = db.integrations.find((i) => i.orgId === orgA.id);
  const betaCustomer = db.customers.find((c) => c.orgId === orgB.id);
  const betaInvoice = db.invoices.find((i) => i.orgId === orgB.id);
  const betaReport = db.reports.find((r) => r.orgId === orgB.id && r.requiredPlan === "Business");
  const alphaReport = db.reports.find((r) => r.orgId === orgA.id);
  const staleProject = db.projects.find(
    (p) => p.orgId === orgA.id && p.visibility === "private" && p.ownerId !== user("david").id
  );
  const staleTeam = db.teams.find((t) => t.id === staleProject.teamId);
  const apiKey = db.apiKeys.find((k) => k.ownerId === user("david").id && k.orgId === orgA.id);
  const apiProject = db.projects.find((p) => p.orgId === orgA.id && p.ownerId === user("david").id);
  const shared = db.sharedLinks.find((s) => s.orgId === orgA.id && s.objectType === "document");
  const siblingDoc = db.documents.find(
    (d) => d.orgId === shared.orgId && d.projectId === shared.projectId && d.id !== shared.objectId
  );
  const alternateProject = db.projects.find((p) => p.orgId === orgA.id && p.visibility === "private");

  return [
    {
      class: "A1",
      difficulty: 2,
      routeKey: "documents.read",
      module: "Documents",
      objectType: "document",
      operation: "read",
      endpoint: "GET /api/v2/documents/{documentId}",
      objectId: alphaPrivateDoc.id,
      orgId: orgA.id,
      attackerUserId: user("david").id,
      victimUserId: alphaPrivateDoc.ownerId,
      parameter: "documentId",
      boundary: "Only the document owner, project managers, or authorized project members should read a private document.",
      impact: "A user can retrieve a private project document they do not own.",
      fix: "Load the document, resolve its project and organization, and enforce object ownership or project authorization before returning content."
    },
    {
      class: "A1",
      difficulty: 2,
      routeKey: "tasks.modify",
      module: "Tasks",
      objectType: "task",
      operation: "modify",
      endpoint: "PATCH /api/v2/tasks/{taskId}",
      objectId: alphaTask.id,
      orgId: orgA.id,
      attackerUserId: user("david").id,
      victimUserId: alphaTask.assigneeId,
      parameter: "taskId",
      boundary: "Only the assignee, project owner, or manager should modify a task.",
      impact: "A contributor can change another user's task state and due date.",
      fix: "Authorize against the task's project and assignee before applying updates."
    },
    {
      class: "A1",
      difficulty: 3,
      routeKey: "files.delete",
      module: "Files",
      objectType: "file",
      operation: "delete",
      endpoint: "DELETE /api/v2/files/{fileId}",
      objectId: alphaPrivateFile.id,
      orgId: orgA.id,
      attackerUserId: user("david").id,
      victimUserId: alphaPrivateFile.ownerId,
      parameter: "fileId",
      boundary: "Only the file owner or a project manager should delete a private file.",
      impact: "A user can remove a private attachment owned by another teammate.",
      fix: "Enforce the same file ownership and project write checks before deleting as the UI uses before showing destructive controls.",
      sideEffectStatus: 403
    },
    {
      class: "A1",
      difficulty: 2,
      routeKey: "support.read",
      module: "Support",
      objectType: "support ticket",
      operation: "read",
      endpoint: "GET /api/v1/support/tickets/{ticketId}",
      objectId: alphaTicket.id,
      orgId: orgA.id,
      attackerUserId: user("david").id,
      victimUserId: alphaTicket.requesterId,
      parameter: "ticketId",
      boundary: "Only the requester and organization administrators should view support tickets.",
      impact: "A member can read another user's support conversation.",
      fix: "Bind ticket reads to the requester or an administrator membership in the ticket's organization."
    },
    {
      class: "A2",
      difficulty: 3,
      routeKey: "org.settings.update",
      module: "Organization Settings",
      objectType: "organization settings",
      operation: "modify",
      endpoint: "PATCH /api/v1/organizations/{organizationId}/settings",
      objectId: orgA.id,
      orgId: orgA.id,
      attackerUserId: user("david").id,
      victimUserId: user("alice").id,
      parameter: "organizationId",
      boundary: "Only owners and administrators should change organization-wide settings.",
      impact: "A member can alter workspace security or billing preferences.",
      fix: "Enforce function-level role checks server-side for organization settings mutations."
    },
    {
      class: "A2",
      difficulty: 3,
      routeKey: "webhooks.create",
      module: "Webhooks",
      objectType: "webhook",
      operation: "create",
      endpoint: "POST /api/v1/webhooks",
      objectId: orgA.id,
      orgId: orgA.id,
      attackerUserId: user("david").id,
      victimUserId: user("bob").id,
      parameter: "organizationId",
      boundary: "Only administrators should create outbound webhooks.",
      impact: "A member can register an outbound webhook from the organization.",
      fix: "Check the actor's role before creating webhook records or delivery secrets."
    },
    {
      class: "A2",
      difficulty: 4,
      routeKey: "integrations.update",
      module: "Integrations",
      objectType: "integration",
      operation: "modify",
      endpoint: "PATCH /api/v1/integrations/{integrationId}",
      objectId: alphaIntegration.id,
      orgId: orgA.id,
      attackerUserId: user("charlie").id,
      victimUserId: user("bob").id,
      parameter: "integrationId",
      boundary: "Only organization administrators should update integration configuration.",
      impact: "A manager can change connected app settings without administrator permission.",
      fix: "Separate project-management capability from organization integration administration."
    },
    {
      class: "B1",
      difficulty: 4,
      routeKey: "customers.list",
      module: "Customers",
      objectType: "customer",
      operation: "read",
      endpoint: "GET /api/v2/customers?organizationId={organizationId}",
      objectId: betaCustomer.id,
      orgId: orgA.id,
      victimOrgId: orgB.id,
      attackerUserId: user("david").id,
      victimUserId: user("henry").id,
      parameter: "organizationId",
      boundary: "Organization A users should never list Organization B customers.",
      impact: "A tenant identifier swap exposes customer records across workspaces.",
      fix: "Resolve the organization from the authenticated membership, not only from a client-supplied parameter."
    },
    {
      class: "B1",
      difficulty: 4,
      routeKey: "invoices.read",
      module: "Billing",
      objectType: "invoice",
      operation: "read",
      endpoint: "GET /api/v2/billing/invoices/{invoiceId}",
      objectId: betaInvoice.id,
      orgId: orgA.id,
      victimOrgId: orgB.id,
      attackerUserId: user("bob").id,
      victimUserId: user("grace").id,
      parameter: "invoiceId",
      boundary: "Billing administrators should only access invoices in their own organization.",
      impact: "An administrator from one tenant can retrieve another tenant's invoice.",
      fix: "Combine role checks with tenant ownership checks on the invoice itself."
    },
    {
      class: "B2",
      difficulty: 5,
      routeKey: "mobile.report.summary",
      module: "Reports",
      objectType: "report",
      operation: "read",
      endpoint: "GET /api/mobile/v1/reports/{reportId}/summary",
      objectId: alphaReport.id,
      orgId: orgA.id,
      attackerUserId: null,
      victimUserId: user("alice").id,
      parameter: "reportId",
      boundary: "Report summaries should require an authenticated user with organization access.",
      impact: "A report can be fetched without a valid session.",
      fix: "Run the same authentication and organization authorization middleware on mobile and web reporting routes."
    },
    {
      class: "B3",
      difficulty: 6,
      routeKey: "legacy.project.configuration",
      module: "Projects",
      objectType: "project settings",
      operation: "modify",
      endpoint: "PATCH /api/legacy/v1/projects/{projectId}/configuration",
      objectId: alternateProject.id,
      orgId: orgA.id,
      attackerUserId: user("eve").id,
      victimUserId: alternateProject.ownerId,
      parameter: "projectId",
      boundary: "Alternate routes should enforce the same role and project write checks as the canonical route.",
      impact: "A read-only user can modify project configuration through a legacy path.",
      fix: "Centralize project settings authorization and reuse it across canonical, legacy, mobile, and GraphQL routes."
    },
    {
      class: "B4",
      difficulty: 7,
      routeKey: "projects.read.stale-team",
      module: "Teams",
      objectType: "project",
      operation: "read",
      endpoint: "GET /api/v2/projects/{projectId}",
      objectId: staleProject.id,
      orgId: orgA.id,
      attackerUserId: user("david").id,
      victimUserId: user("charlie").id,
      staleTeamId: staleTeam.id,
      lifecycleMarker: `team:${staleTeam.id}:remove:${user("david").id}`,
      parameter: "team membership",
      boundary: "Team project access should disappear as soon as the user is removed from the team.",
      impact: "A removed team member can still retrieve a team-scoped project after membership revocation.",
      fix: "Evaluate live team membership at request time and invalidate cached project grants when memberships change.",
      transitionDone: false
    },
    {
      class: "C1",
      difficulty: 5,
      routeKey: "reports.export",
      module: "Reports",
      objectType: "report export",
      operation: "export",
      endpoint: "POST /api/v1/reports/{reportId}/export",
      objectId: betaReport.id,
      orgId: orgB.id,
      attackerUserId: user("grace").id,
      victimUserId: user("frank").id,
      feature: "advanced-report-export",
      parameter: "reportId",
      boundary: "Free workspaces should not invoke Business report export jobs.",
      impact: "A Free plan administrator can start a premium export job.",
      fix: "Perform entitlement checks on the server immediately before creating export jobs."
    },
    {
      class: "C2",
      difficulty: 5,
      routeKey: "email.change.verify",
      module: "Security Settings",
      objectType: "email change request",
      operation: "verify",
      endpoint: "POST /api/v1/account/email-change/verify",
      objectId: null,
      orgId: orgA.id,
      attackerUserId: user("david").id,
      victimUserId: user("eve").id,
      parameter: "userId",
      boundary: "A verification code should apply only to the account that created the email-change request.",
      impact: "A verified email-change workflow can update another account's notification email.",
      fix: "Ignore client-supplied account identifiers during verification and apply changes to the request owner only.",
      workflow: "email-change"
    },
    {
      class: "C3",
      difficulty: 6,
      routeKey: "api.projects.update",
      module: "Developer API",
      objectType: "project",
      operation: "modify",
      endpoint: "PATCH /api/v3/projects/{projectId}",
      objectId: apiProject.id,
      orgId: orgA.id,
      attackerUserId: user("david").id,
      victimUserId: user("alice").id,
      apiKeyId: apiKey.id,
      missingScope: "write:projects",
      parameter: "API key scope",
      boundary: "API keys with read-only project scope should not modify project records.",
      impact: "A read-only API key can update a project.",
      fix: "Check token scopes per operation, not only token validity and tenant membership."
    },
    {
      class: "C4",
      difficulty: 6,
      routeKey: "shared.document.read",
      module: "Shared Links",
      objectType: "document",
      operation: "read",
      endpoint: "GET /api/share/documents/{token}?documentId={documentId}",
      objectId: siblingDoc.id,
      orgId: orgA.id,
      attackerUserId: null,
      victimUserId: siblingDoc.ownerId,
      sharedLinkId: shared.id,
      sharedToken: shared.token,
      parameter: "documentId",
      boundary: "A delegated document link should only grant access to the exact shared document.",
      impact: "A shared-link recipient can change the object reference and read a sibling document.",
      fix: "Bind delegated access to the shared object's immutable identifier and reject overrides."
    }
  ];
}

function makeOrg(name, plan, rng) {
  return {
    id: uuid(),
    name,
    slug: slugify(name),
    plan,
    status: "active",
    logo: `/assets/org-${maybe(rng) ? "a" : "b"}.svg`,
    createdAt: addDays(-Math.floor(rng() * 420 + 30)),
    settings: {
      domainRestriction: maybe(rng),
      defaultProjectVisibility: maybe(rng) ? "team" : "organization",
      sessionTimeoutMinutes: pick(rng, [30, 60, 120]),
      invoiceApprovals: maybe(rng),
      auditRetentionDays: pick(rng, [90, 180, 365])
    }
  };
}

function makeMembership(user, org, role, rng) {
  return {
    id: uuid(),
    userId: user.id,
    orgId: org.id,
    role,
    title: roleTitle[role],
    status: "active",
    joinedAt: addDays(-Math.floor(rng() * 180 + 30))
  };
}

function makeTeam(org, name, members) {
  return {
    id: uuid(),
    orgId: org.id,
    name,
    description: `${name} coordination group`,
    memberIds: members.map((m) => m.id),
    createdAt: addDays(-60)
  };
}

function makeProject(org, team, owner, name, visibility, rng) {
  return {
    id: uuid(),
    ref: `PRJ-${Math.floor(rng() * 8000 + 1200)}`,
    orgId: org.id,
    teamId: team.id,
    ownerId: owner.id,
    name,
    summary: `${name} tracks milestones, operational decisions, and accountable owners.`,
    visibility,
    lifecycle: "active",
    health: pick(rng, ["on_track", "watch", "at_risk"]),
    budgetCents: Math.floor(rng() * 9000000 + 500000),
    updatedAt: addHours(-Math.floor(rng() * 90)),
    settings: {
      clientVisible: maybe(rng),
      taskApprovalRequired: maybe(rng),
      externalSharing: maybe(rng)
    }
  };
}

function makeTask(project, assignee, title, status, rng) {
  return {
    id: uuid(),
    orgId: project.orgId,
    projectId: project.id,
    assigneeId: assignee.id,
    title,
    status,
    priority: pick(rng, ["low", "medium", "high"]),
    dueAt: addDays(Math.floor(rng() * 18 + 2)),
    updatedAt: addHours(-Math.floor(rng() * 120))
  };
}

function makeComment(project, task, author, rng) {
  return {
    id: uuid(),
    orgId: project.orgId,
    projectId: project.id,
    taskId: task.id,
    authorId: author.id,
    body: pick(rng, [
      "I updated the dependency notes after the customer sync.",
      "Waiting on a confirmation from finance before closing this out.",
      "The latest CSV import passed validation in the sandbox.",
      "Please keep this aligned with the launch timeline."
    ]),
    createdAt: addHours(-Math.floor(rng() * 72))
  };
}

function makeDocument(org, project, owner, title, visibility, rng) {
  return {
    id: uuid(),
    orgId: org.id,
    projectId: project.id,
    ownerId: owner.id,
    title,
    visibility,
    lifecycle: "active",
    classification: visibility === "private" ? "internal" : "workspace",
    body: `${title}\n\nObjective\n${project.summary}\n\nRecent notes\n- ${pick(rng, [
      "Confirm stakeholder approvals before external sharing.",
      "Keep finance-only fields out of customer-facing exports.",
      "Map each dependency to a named owner.",
      "Review the integration settings before the next rollout."
    ])}\n- Generated from the current workspace planning cycle.`,
    updatedAt: addHours(-Math.floor(rng() * 100))
  };
}

function makeFile(org, project, owner, filename, visibility, rng) {
  return {
    id: uuid(),
    orgId: org.id,
    projectId: project.id,
    ownerId: owner.id,
    filename,
    visibility,
    lifecycle: "active",
    storageKey: `${org.slug}/${project.ref.toLowerCase()}/${uuid()}-${filename}`,
    size: Math.floor(rng() * 5000000 + 24000),
    contentType: filename.endsWith(".json") ? "application/json" : filename.endsWith(".csv") ? "text/csv" : "application/pdf",
    uploadedAt: addHours(-Math.floor(rng() * 160))
  };
}

function makeCustomer(org, owner, name, rng) {
  return {
    id: uuid(),
    orgId: org.id,
    ownerId: owner.id,
    name,
    domain: `${slugify(name)}.example`,
    health: pick(rng, ["green", "yellow", "red"]),
    arrCents: Math.floor(rng() * 15000000 + 800000),
    updatedAt: addHours(-Math.floor(rng() * 80))
  };
}

function makeInvoice(org, customer, amountCents, status, rng) {
  return {
    id: uuid(),
    orgId: org.id,
    customerId: customer.id,
    number: `INV-${Math.floor(rng() * 90000 + 10000)}`,
    amountCents,
    currency: "USD",
    status,
    dueAt: addDays(Math.floor(rng() * 40 + 5)),
    memo: "Professional services and platform usage",
    updatedAt: addHours(-Math.floor(rng() * 80))
  };
}

function makePayment(org, invoice, amountCents, status, rng) {
  return {
    id: uuid(),
    orgId: org.id,
    invoiceId: invoice.id,
    amountCents,
    status,
    processorRef: `pay_${token(10)}`,
    postedAt: addHours(-Math.floor(rng() * 140))
  };
}

function makeReport(org, title, requiredPlan, category, rng) {
  return {
    id: uuid(),
    orgId: org.id,
    title,
    category,
    requiredPlan,
    rows: Math.floor(rng() * 7000 + 400),
    summary: `${title} combines activity, billing, and project delivery signals.`,
    updatedAt: addHours(-Math.floor(rng() * 60))
  };
}

function makeIntegration(org, provider, owner, rng) {
  return {
    id: uuid(),
    orgId: org.id,
    provider,
    ownerId: owner.id,
    enabled: true,
    status: pick(rng, ["healthy", "degraded", "healthy"]),
    config: {
      syncCustomers: maybe(rng),
      syncInvoices: maybe(rng),
      defaultChannel: provider === "Slack" ? "#launch-ops" : null
    },
    updatedAt: addHours(-Math.floor(rng() * 90))
  };
}

function makeWebhook(org, integration, owner, rng) {
  return {
    id: uuid(),
    orgId: org.id,
    integrationId: integration.id,
    createdBy: owner.id,
    url: `https://hooks.${org.slug}.example/${token(6)}`,
    events: sample(rng, ["project.updated", "invoice.paid", "task.completed", "customer.created"], 2),
    enabled: true,
    secretLast4: token(3).slice(-4),
    createdAt: addDays(-Math.floor(rng() * 120 + 2))
  };
}

function makeApiKey(org, owner, name, scopes, rng) {
  const secret = `nx_${token(24)}`;
  return {
    id: uuid(),
    orgId: org.id,
    ownerId: owner.id,
    name,
    token: secret,
    last4: secret.slice(-4),
    scopes,
    status: "active",
    createdAt: addDays(-Math.floor(rng() * 90 + 1)),
    lastUsedAt: maybe(rng) ? addHours(-Math.floor(rng() * 48)) : null
  };
}

function makeTicket(org, requester, subject, rng) {
  return {
    id: uuid(),
    ref: `SUP-${Math.floor(rng() * 900000 + 100000)}`,
    orgId: org.id,
    requesterId: requester.id,
    subject,
    status: pick(rng, ["open", "waiting_on_customer", "triaged"]),
    priority: pick(rng, ["normal", "high"]),
    body: "Support conversation with reproduction details and account-specific diagnostics.",
    updatedAt: addHours(-Math.floor(rng() * 80))
  };
}

function makeInvitation(org, inviter, email, role, rng) {
  return {
    id: uuid(),
    orgId: org.id,
    invitedBy: inviter.id,
    email,
    role,
    status: "pending",
    token: token(18),
    expiresAt: addDays(Math.floor(rng() * 10 + 2)),
    createdAt: addHours(-Math.floor(rng() * 24))
  };
}

function makeSharedLink(org, object, creator, rng) {
  return {
    id: uuid(),
    orgId: org.id,
    projectId: object.projectId,
    objectType: object.filename ? "file" : "document",
    objectId: object.id,
    createdBy: creator.id,
    token: token(18),
    permission: "view",
    expiresAt: addDays(Math.floor(rng() * 14 + 2)),
    createdAt: addHours(-Math.floor(rng() * 48))
  };
}

function makeMessage(org, team, author, body) {
  return {
    id: uuid(),
    orgId: org.id,
    teamId: team.id,
    authorId: author.id,
    body,
    createdAt: addHours(-6)
  };
}

function makeEvent(org, title, project, startsAt) {
  return {
    id: uuid(),
    orgId: org.id,
    projectId: project.id,
    title,
    startsAt,
    endsAt: addHours(2),
    visibility: "organization"
  };
}

function makeNotification(user, org, message, objectType, objectId) {
  return {
    id: uuid(),
    userId: user.id,
    orgId: org.id,
    message,
    objectType,
    objectId,
    read: false,
    createdAt: addHours(-8)
  };
}

function makeAudit(org, actor, action, targetType, targetId) {
  return {
    id: uuid(),
    orgId: org.id,
    actorId: actor.id,
    action,
    targetType,
    targetId,
    ip: `198.51.100.${20 + (actor.id.charCodeAt(0) % 180)}`,
    createdAt: addHours(-12)
  };
}

function usersForOrg(memberships, users, orgId) {
  const ids = new Set(memberships.filter((m) => m.orgId === orgId).map((m) => m.userId));
  return users.filter((u) => ids.has(u.id));
}
