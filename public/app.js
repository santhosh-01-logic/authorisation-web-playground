const state = {
  status: null,
  me: null,
  csrfToken: null,
  view: "dashboard",
  orgId: null,
  selectedProjectId: null,
  selectedTeamId: null,
  selectedDocumentId: null,
  selectedTicketId: null
};

const navGroups = [
  {
    label: "Workspace",
    items: [
      ["dashboard", "D", "Dashboard"],
      ["organizations", "O", "Organizations"],
      ["teams", "T", "Teams"],
      ["projects", "P", "Projects"],
      ["tasks", "K", "Tasks"]
    ]
  },
  {
    label: "Work",
    items: [
      ["documents", "N", "Documents"],
      ["files", "F", "Files"],
      ["messages", "M", "Messages"],
      ["calendar", "C", "Calendar"],
      ["support", "S", "Support Tickets"]
    ]
  },
  {
    label: "Business",
    items: [
      ["customers", "U", "Customers"],
      ["billing", "$", "Billing"],
      ["reports", "R", "Reports"],
      ["integrations", "I", "Integrations"]
    ]
  },
  {
    label: "Platform",
    items: [
      ["developer", "A", "Developer/API"],
      ["settings", "G", "Security Settings"],
      ["research", "V", "Research Review"]
    ]
  }
];

const app = document.querySelector("#app");

document.addEventListener("click", onClick);
document.addEventListener("change", onChange);
document.addEventListener("submit", onSubmit);

init();

async function init() {
  state.status = await api("/api/training/status", { authOptional: true });
  try {
    const me = await api("/api/auth/me");
    state.me = me.user;
    state.csrfToken = me.csrfToken;
    ensureOrg();
  } catch {
    state.me = null;
  }
  render();
  if (state.me) renderView();
}

async function api(path, options = {}) {
  const headers = { Accept: "application/json", ...(options.headers || {}) };
  const method = options.method || "GET";
  let body;
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.body);
  }
  if (state.csrfToken && ["POST", "PATCH", "PUT", "DELETE"].includes(method) && !headers.Authorization) {
    headers["X-CSRF-Token"] = state.csrfToken;
  }
  const response = await fetch(path, {
    method,
    headers,
    body,
    credentials: "include"
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  if (!response.ok) {
    const error = new Error(data?.error?.message || `Request failed with ${response.status}`);
    error.status = response.status;
    error.data = data;
    if (options.authOptional && response.status === 401) return null;
    throw error;
  }
  return data;
}

function render() {
  if (!state.me) {
    renderLogin();
    return;
  }
  renderShell();
}

function renderLogin() {
  const accounts = state.status.accounts
    .map(
      (account) => `
        <button class="account-button" data-login="${h(account.id)}">
          <img class="avatar" src="${h(account.avatar)}" alt="" />
          <span>
            <strong>${h(account.name)}</strong>
            <span class="muted small">${h(account.title)}</span>
            <span class="small">${account.organizations.map((org) => `${h(org.name)} · ${h(org.role)}`).join("<br>")}</span>
          </span>
        </button>`
    )
    .join("");
  app.innerHTML = `
    <div class="login-shell">
      <section class="login-brand">
        <div class="brand-row">
          <img src="/assets/nexora-mark.svg" alt="" />
          <span>Nexora</span>
        </div>
        <div class="session-panel">
          <h1>${h(state.status.environment)}</h1>
          <p class="muted">Session #${h(state.status.session.id)} · Level ${h(state.status.session.difficulty)}</p>
          <div class="toolbar">
            <select id="difficulty-select" aria-label="Difficulty">
              ${[1, 2, 3, 4, 5, 6, 7, 8].map((level) => `<option value="${level}">Level ${level}</option>`).join("")}
            </select>
            <button class="button" data-reset-session>Reset Session</button>
          </div>
        </div>
        <p class="small muted">Accounts available: ${h(state.status.accounts.map((account) => account.displayName).join(", "))}</p>
      </section>
      <main class="login-main">
        <div class="view-head">
          <div>
            <h1>Choose Account</h1>
            <p class="muted">Use any test account in this local environment.</p>
          </div>
        </div>
        <div class="account-grid">${accounts}</div>
      </main>
    </div>`;
}

function renderShell() {
  const orgs = state.me.memberships.map((membership) => membership.organization);
  const activeOrg = currentOrg();
  const nav = navGroups
    .map(
      (group) => `
      <div class="nav-group">
        <div class="nav-label">${h(group.label)}</div>
        ${group.items
          .map(
            ([id, icon, label]) => `
            <button class="nav-button ${state.view === id ? "active" : ""}" data-view="${id}">
              <span class="nav-icon">${h(icon)}</span><span>${h(label)}</span>
            </button>`
          )
          .join("")}
      </div>`
    )
    .join("");
  app.innerHTML = `
    <div class="app-shell">
      <aside class="sidebar">
        <div class="brand-row">
          <img class="app-logo" src="/assets/nexora-mark.svg" alt="" />
          <span>Nexora</span>
        </div>
        ${nav}
      </aside>
      <section class="main">
        <header class="topbar">
          <div>
            <strong>${h(labelForView(state.view))}</strong>
            <div class="small muted">Session #${h(state.status.session.id)} · ${h(activeOrg?.name || "No organization selected")}</div>
          </div>
          <div class="topbar-controls">
            <select id="org-select" aria-label="Organization">
              ${orgs.map((org) => `<option value="${h(org.id)}" ${org.id === state.orgId ? "selected" : ""}>${h(org.name)} · ${h(org.plan)}</option>`).join("")}
            </select>
            <select id="account-switcher" aria-label="Account">
              <option value="">${h(state.me.name)}</option>
              ${state.status.accounts.map((account) => `<option value="${h(account.id)}">${h(account.name)}</option>`).join("")}
            </select>
            <button class="button" data-logout>Sign out</button>
          </div>
        </header>
        <main class="content" id="content"></main>
      </section>
    </div>`;
}

async function renderView() {
  const content = document.querySelector("#content");
  if (!content) return;
  content.innerHTML = `<div class="empty">Loading...</div>`;
  try {
    const view = {
      dashboard: viewDashboard,
      organizations: viewOrganizations,
      teams: viewTeams,
      projects: viewProjects,
      tasks: viewTasks,
      documents: viewDocuments,
      files: viewFiles,
      messages: viewMessages,
      calendar: viewCalendar,
      customers: viewCustomers,
      billing: viewBilling,
      reports: viewReports,
      integrations: viewIntegrations,
      developer: viewDeveloper,
      support: viewSupport,
      settings: viewSettings,
      research: viewResearch
    }[state.view];
    content.innerHTML = await view();
  } catch (error) {
    content.innerHTML = `<div class="error-box">${h(error.message)}</div>`;
  }
}

async function viewDashboard() {
  const data = await api("/api/v1/dashboard");
  return `
    <div class="view-head">
      <div><h1>Dashboard</h1><p class="muted">${h(data.user.title)}</p></div>
      <span class="badge">Level ${h(state.status.session.difficulty)}</span>
    </div>
    <div class="grid cols-3">
      ${metric("Projects", data.metrics.projects)}
      ${metric("Tasks", data.metrics.tasks)}
      ${metric("Documents", data.metrics.documents)}
    </div>
    <div class="split" style="margin-top:16px">
      <div class="table-wrap">
        <h2>Recent Projects</h2>
        ${projectTable(data.projects)}
      </div>
      <div class="stack">
        <div class="panel">
          <h2>Notifications</h2>
          ${list(data.notifications.map((n) => `${h(n.message)}<br><span class="small muted">${h(n.createdAt)}</span>`))}
        </div>
        <div class="panel">
          <h2>Activity</h2>
          ${list(data.recentActivity.map((a) => `${h(a.action)} · ${h(a.actor?.name || "System")}<br><span class="small muted">${h(a.targetType)} ${h(a.targetId)}</span>`))}
        </div>
      </div>
    </div>`;
}

async function viewOrganizations() {
  const orgs = await api("/api/v1/organizations");
  const org = await api(`/api/v1/organizations/${encodeURIComponent(state.orgId)}`);
  const members = await api(`/api/v1/organizations/${encodeURIComponent(state.orgId)}/members`);
  let audits = { data: [] };
  try {
    audits = await api(`/api/v1/organizations/${encodeURIComponent(state.orgId)}/audit-logs`);
  } catch {}
  return `
    <div class="view-head">
      <div><h1>Organizations</h1><p class="muted">${h(org.organization.name)} · ${h(org.organization.plan)}</p></div>
      <button class="button" data-save-org-setting>Save Setting</button>
    </div>
    <div class="grid cols-3">
      ${orgs.data.map((item) => `<div class="metric"><span class="muted">${h(item.plan)}</span><strong>${h(item.name)}</strong><span class="small">${h(item.role)}</span></div>`).join("")}
    </div>
    <div class="split" style="margin-top:16px">
      <div class="table-wrap">
        <h2>Members</h2>
        ${table(["Name", "Role", "Status"], members.data.map((m) => [userChip(m.user), badge(m.role), h(m.status)]))}
      </div>
      <div class="stack">
        <form class="form-panel" data-form="org-setting">
          <h2>Settings</h2>
          <label>Session timeout<input name="sessionTimeoutMinutes" type="number" value="${h(org.organization.settings.sessionTimeoutMinutes)}" /></label>
          <label>Default visibility<select name="defaultProjectVisibility"><option>team</option><option ${org.organization.settings.defaultProjectVisibility === "organization" ? "selected" : ""}>organization</option></select></label>
          <button class="button primary" type="submit">Save</button>
        </form>
        <div class="panel">
          <h2>Audit Logs</h2>
          ${list(audits.data.slice(0, 8).map((a) => `${h(a.action)}<br><span class="small muted">${h(a.actor?.name || "System")} · ${h(a.createdAt)}</span>`))}
        </div>
      </div>
    </div>`;
}

async function viewTeams() {
  const teams = await api(`/api/v1/teams?organizationId=${encodeURIComponent(state.orgId)}`);
  const selected = state.selectedTeamId || teams.data[0]?.id;
  state.selectedTeamId = selected;
  const detail = selected ? await api(`/api/v1/teams/${encodeURIComponent(selected)}`) : null;
  return `
    <div class="view-head"><div><h1>Teams</h1><p class="muted">${teams.data.length} teams</p></div></div>
    <div class="split">
      <div class="table-wrap">
        <h2>Teams</h2>
        ${table(["Name", "Members", "Projects", ""], teams.data.map((t) => [h(t.name), String(t.members.length), String(t.projectCount), `<button class="row-action" data-open-team="${h(t.id)}">Open</button>`]))}
      </div>
      <div class="panel">
        <h2>${h(detail?.team.name || "Team")}</h2>
        ${
          detail
            ? table(["Member", ""], detail.team.members.map((m) => [userChip(m), `<button class="row-action" data-remove-team-member="${h(detail.team.id)}" data-user="${h(m.id)}">Remove</button>`]))
            : empty("No team selected.")
        }
      </div>
    </div>`;
}

async function viewProjects() {
  const projects = await api(`/api/v2/projects?organizationId=${encodeURIComponent(state.orgId)}&limit=50`);
  const selected = state.selectedProjectId || projects.data[0]?.id;
  state.selectedProjectId = selected;
  const detail = selected ? await api(`/api/v2/projects/${encodeURIComponent(selected)}`) : null;
  let tasks = { data: [] };
  if (selected) {
    try {
      tasks = await api(`/api/v2/projects/${encodeURIComponent(selected)}/tasks`);
    } catch {}
  }
  return `
    <div class="view-head">
      <div><h1>Projects</h1><p class="muted">${projects.pagination.total} visible projects</p></div>
      <button class="button" data-legacy-save-project="${h(selected || "")}">Save Configuration</button>
    </div>
    <div class="split">
      <div class="table-wrap">
        <h2>Project List</h2>
        ${projectTable(projects.data)}
      </div>
      <div class="stack">
        ${detail ? projectDetail(detail.project) : empty("No project selected.")}
        <div class="table-wrap"><h2>Tasks</h2>${taskTable(tasks.data)}</div>
      </div>
    </div>`;
}

async function viewTasks() {
  const projects = await api(`/api/v2/projects?organizationId=${encodeURIComponent(state.orgId)}&limit=50`);
  const rows = [];
  for (const project of projects.data.slice(0, 8)) {
    try {
      const tasks = await api(`/api/v2/projects/${encodeURIComponent(project.id)}/tasks`);
      for (const task of tasks.data) rows.push([h(project.name), h(task.title), userChip(task.assignee), badge(task.status), `<button class="row-action" data-touch-task="${h(task.id)}">Update</button>`]);
    } catch {}
  }
  return `<div class="view-head"><div><h1>Tasks</h1><p class="muted">Project task activity</p></div></div><div class="table-wrap">${table(["Project", "Task", "Assignee", "Status", ""], rows)}</div>`;
}

async function viewDocuments() {
  const docs = await api(`/api/v2/documents?organizationId=${encodeURIComponent(state.orgId)}`);
  const selected = state.selectedDocumentId || docs.data[0]?.id;
  state.selectedDocumentId = selected;
  let detail = null;
  if (selected) {
    try {
      detail = await api(`/api/v2/documents/${encodeURIComponent(selected)}`);
    } catch {}
  }
  return `
    <div class="view-head"><div><h1>Documents</h1><p class="muted">${docs.data.length} visible documents</p></div></div>
    <div class="split">
      <div class="table-wrap">
        ${table(["Title", "Owner", "Visibility", ""], docs.data.map((d) => [h(d.title), userChip(d.owner), badge(d.visibility), `<button class="row-action" data-open-document="${h(d.id)}">Open</button>`]))}
      </div>
      <div class="panel">
        <h2>${h(detail?.document.title || "Document")}</h2>
        ${detail ? `<p class="muted">${h(detail.document.classification)} · ${h(detail.document.visibility)}</p><pre class="pre">${h(detail.document.body)}</pre>${detail.document.sharedLink ? `<p class="small muted">Shared token: ${h(detail.document.sharedLink.token)}</p>` : ""}` : empty("No document selected.")}
      </div>
    </div>`;
}

async function viewFiles() {
  const files = await api(`/api/v2/files?organizationId=${encodeURIComponent(state.orgId)}`);
  return `
    <div class="view-head"><div><h1>Files</h1><p class="muted">${files.data.length} visible files</p></div></div>
    <div class="table-wrap">
      ${table(["Filename", "Owner", "Visibility", "Size", ""], files.data.map((f) => [h(f.filename), userChip(f.owner), badge(f.visibility), bytes(f.size), `<button class="row-action" data-download-file="${h(f.id)}">Download</button> <button class="row-action" data-delete-file="${h(f.id)}">Delete</button>`]))}
    </div>`;
}

async function viewMessages() {
  const teams = await api(`/api/v1/teams?organizationId=${encodeURIComponent(state.orgId)}`);
  const rows = [];
  for (const team of teams.data) {
    try {
      const messages = await api(`/api/v1/messages?teamId=${encodeURIComponent(team.id)}`);
      for (const message of messages.data) rows.push([h(team.name), userChip(message.author), h(message.body), h(message.createdAt)]);
    } catch {}
  }
  return `<div class="view-head"><div><h1>Messages</h1><p class="muted">Team channels</p></div></div><div class="table-wrap">${table(["Team", "Author", "Message", "Created"], rows)}</div>`;
}

async function viewCalendar() {
  const events = await api(`/api/v2/calendar?organizationId=${encodeURIComponent(state.orgId)}`);
  return `<div class="view-head"><div><h1>Calendar</h1><p class="muted">Scheduled workspace activity</p></div></div><div class="table-wrap">${table(["Title", "Project", "Starts", "Ends"], events.data.map((e) => [h(e.title), h(e.project?.name || ""), h(e.startsAt), h(e.endsAt)]))}</div>`;
}

async function viewCustomers() {
  const customers = await api(`/api/v2/customers?organizationId=${encodeURIComponent(state.orgId)}`);
  return `<div class="view-head"><div><h1>Customers</h1><p class="muted">${customers.data.length} customer records</p></div></div><div class="table-wrap">${table(["Customer", "Owner", "Health", "ARR"], customers.data.map((c) => [h(c.name), userChip(c.owner), badge(c.health), currency(c.arrCents)]))}</div>`;
}

async function viewBilling() {
  const invoices = await safeApi(`/api/v2/billing/invoices?organizationId=${encodeURIComponent(state.orgId)}`);
  const payments = await safeApi(`/api/v2/billing/payments?organizationId=${encodeURIComponent(state.orgId)}`);
  if (invoices.error) return `<div class="view-head"><div><h1>Billing</h1><p class="muted">Invoices and payments</p></div></div><div class="error-box">${h(invoices.error.message)}</div>`;
  return `<div class="view-head"><div><h1>Billing</h1><p class="muted">Invoices and payments</p></div></div><div class="grid cols-2"><div class="table-wrap"><h2>Invoices</h2>${table(["Number", "Customer", "Status", "Amount"], invoices.data.data.map((i) => [h(i.number), h(i.customer?.name || ""), badge(i.status), currency(i.amountCents)]))}</div><div class="table-wrap"><h2>Payments</h2>${table(["Reference", "Status", "Amount", "Posted"], (payments.data?.data || []).map((p) => [h(p.processorRef), badge(p.status), currency(p.amountCents), h(p.postedAt)]))}</div></div>`;
}

async function viewReports() {
  const reports = await api(`/api/v1/reports?organizationId=${encodeURIComponent(state.orgId)}`);
  return `<div class="view-head"><div><h1>Reports</h1><p class="muted">Analytics and exports</p></div></div><div class="table-wrap">${table(["Report", "Category", "Plan", "Rows", ""], reports.data.map((r) => [h(r.title), h(r.category), badge(r.requiredPlan, r.entitlementAvailable ? "ok" : "warn"), String(r.rows), `<button class="row-action" data-export-report="${h(r.id)}" ${r.canExport ? "" : "disabled"}>Export</button>`]))}</div>`;
}

async function viewIntegrations() {
  const integrations = await api(`/api/v1/integrations?organizationId=${encodeURIComponent(state.orgId)}`);
  const webhooks = await api(`/api/v1/webhooks?organizationId=${encodeURIComponent(state.orgId)}`);
  return `
    <div class="view-head"><div><h1>Integrations</h1><p class="muted">Connected systems and webhooks</p></div></div>
    <div class="grid cols-2">
      <div class="table-wrap"><h2>Integrations</h2>${table(["Provider", "Status", "Enabled", ""], integrations.data.map((i) => [h(i.provider), badge(i.status), String(i.enabled), `<button class="row-action" data-toggle-integration="${h(i.id)}">Toggle</button>`]))}</div>
      <form class="form-panel" data-form="webhook">
        <h2>New Webhook</h2>
        <input type="hidden" name="integrationId" value="${h(integrations.data[0]?.id || "")}" />
        <label>URL<input name="url" value="https://hooks.example.test/inbound" /></label>
        <label>Event<input name="event" value="project.updated" /></label>
        <button class="button primary" type="submit">Create</button>
      </form>
      <div class="table-wrap" style="grid-column:1/-1"><h2>Webhooks</h2>${table(["URL", "Integration", "Events", "Enabled"], webhooks.data.map((w) => [h(w.url), h(w.integration?.provider || ""), h(w.events.join(", ")), String(w.enabled)]))}</div>
    </div>`;
}

async function viewDeveloper() {
  const keys = await api(`/api/v1/developer/api-keys?organizationId=${encodeURIComponent(state.orgId)}`);
  const projects = await api(`/api/v2/projects?organizationId=${encodeURIComponent(state.orgId)}&limit=50`);
  return `
    <div class="view-head"><div><h1>Developer/API</h1><p class="muted">Keys and API request console</p></div></div>
    <div class="split">
      <div class="table-wrap">
        <h2>API Keys</h2>
        ${table(["Name", "Owner", "Scopes", "Token"], keys.data.map((k) => [h(k.name), userChip(k.owner), h(k.scopes.join(", ")), `<code>${h(k.token)}</code>`]))}
      </div>
      <form class="form-panel" data-form="api-console">
        <h2>Project Request</h2>
        <label>API key<select name="token">${keys.data.map((k) => `<option value="${h(k.token)}">${h(k.name)} · ${h(k.last4)}</option>`).join("")}</select></label>
        <label>Project<select name="projectId">${projects.data.map((p) => `<option value="${h(p.id)}">${h(p.name)}</option>`).join("")}</select></label>
        <label>Method<select name="method"><option>GET</option><option>PATCH</option></select></label>
        <label>Name<input name="name" value="API console update" /></label>
        <button class="button primary" type="submit">Send</button>
      </form>
    </div>
    <div id="api-console-result" style="margin-top:16px"></div>`;
}

async function viewSupport() {
  const tickets = await api(`/api/v1/support/tickets?organizationId=${encodeURIComponent(state.orgId)}`);
  const selected = state.selectedTicketId || tickets.data[0]?.id;
  state.selectedTicketId = selected;
  let detail = null;
  if (selected) {
    try {
      detail = await api(`/api/v1/support/tickets/${encodeURIComponent(selected)}`);
    } catch {}
  }
  return `<div class="view-head"><div><h1>Support Tickets</h1><p class="muted">Workspace support cases</p></div></div><div class="split"><div class="table-wrap">${table(["Reference", "Requester", "Status", ""], tickets.data.map((t) => [h(t.ref), userChip(t.requester), badge(t.status), `<button class="row-action" data-open-ticket="${h(t.id)}">Open</button>`]))}</div><div class="panel"><h2>${h(detail?.ticket.subject || "Ticket")}</h2>${detail ? `<p>${h(detail.ticket.body)}</p><p class="muted">${h(detail.ticket.priority)} · ${h(detail.ticket.updatedAt)}</p>` : empty("No ticket selected.")}</div></div>`;
}

async function viewSettings() {
  const settings = await api("/api/v1/account/security");
  return `
    <div class="view-head"><div><h1>Security Settings</h1><p class="muted">${h(settings.security.notificationEmail)}</p></div></div>
    <div class="grid cols-2">
      <form class="form-panel" data-form="email-start">
        <h2>Email Change</h2>
        <label>New email<input name="newEmail" value="${h(state.me.displayName.toLowerCase())}.research@example.test" /></label>
        <button class="button primary" type="submit">Start</button>
      </form>
      <form class="form-panel" data-form="email-verify">
        <h2>Verification</h2>
        <label>Request ID<input name="requestId" /></label>
        <label>Code<input name="code" /></label>
        <label>Account ID<input name="userId" /></label>
        <button class="button primary" type="submit">Verify</button>
      </form>
    </div>
    <div id="settings-result" style="margin-top:16px"></div>
    <div class="table-wrap" style="margin-top:16px"><h2>Sessions</h2>${table(["Created", "Expires", "Current"], settings.security.sessions.map((s) => [h(s.createdAt), h(s.expiresAt), String(s.current)]))}</div>`;
}

async function viewResearch() {
  const history = await api("/api/researcher/history");
  return `
    <div class="view-head"><div><h1>Research Review</h1><p class="muted">${history.metrics.requests} requests · ${history.metrics.endpointsInspected} endpoints</p></div></div>
    <div class="split">
      <form class="form-panel" data-form="finding">
        <h2>Submit Finding</h2>
        <div class="form-grid">
          <label>Vulnerability type<input name="vulnerabilityType" /></label>
          <label>Affected endpoint<input name="affectedEndpoint" /></label>
          <label>Attacker<input name="attacker" /></label>
          <label>Victim<input name="victim" /></label>
          <label>Modified parameter<input name="modifiedParameter" /></label>
          <label>Unauthorized action<input name="unauthorizedAction" /></label>
        </div>
        <label>Original authorization relationship<textarea name="originalAuthorizationRelationship"></textarea></label>
        <label>Evidence<textarea name="evidence"></textarea></label>
        <button class="button primary" type="submit">Submit</button>
      </form>
      <div class="table-wrap">
        <h2>Request History</h2>
        ${table(["Method", "Path", "Status", "User"], history.data.slice(0, 80).map((r) => [h(r.method), h(r.path), badge(String(r.status), r.status < 400 ? "ok" : "warn"), h(r.user?.name || "None")]))}
      </div>
    </div>
    <div id="finding-result" style="margin-top:16px"></div>`;
}

async function onClick(event) {
  const login = event.target.closest("[data-login]");
  if (login) {
    await loginAs(login.dataset.login);
    return;
  }
  const view = event.target.closest("[data-view]");
  if (view) {
    state.view = view.dataset.view;
    renderShell();
    await renderView();
    return;
  }
  if (event.target.closest("[data-logout]")) {
    await api("/api/auth/logout", { method: "POST" });
    state.me = null;
    state.csrfToken = null;
    await init();
    return;
  }
  if (event.target.closest("[data-reset-session]")) {
    const difficulty = document.querySelector("#difficulty-select")?.value;
    await api("/api/training/reset", { method: "POST", body: { difficulty } });
    state.me = null;
    state.csrfToken = null;
    await init();
    toast("Session reset.");
    return;
  }
  const openProject = event.target.closest("[data-open-project]");
  if (openProject) {
    state.selectedProjectId = openProject.dataset.openProject;
    state.view = "projects";
    renderShell();
    await renderView();
    return;
  }
  const openTeam = event.target.closest("[data-open-team]");
  if (openTeam) {
    state.selectedTeamId = openTeam.dataset.openTeam;
    await renderView();
    return;
  }
  const openDocument = event.target.closest("[data-open-document]");
  if (openDocument) {
    state.selectedDocumentId = openDocument.dataset.openDocument;
    await renderView();
    return;
  }
  const openTicket = event.target.closest("[data-open-ticket]");
  if (openTicket) {
    state.selectedTicketId = openTicket.dataset.openTicket;
    await renderView();
    return;
  }
  const removeMember = event.target.closest("[data-remove-team-member]");
  if (removeMember) {
    await api(`/api/v1/teams/${encodeURIComponent(removeMember.dataset.removeTeamMember)}/members/${encodeURIComponent(removeMember.dataset.user)}`, { method: "DELETE" });
    toast("Team membership updated.");
    await renderView();
    return;
  }
  const touchTask = event.target.closest("[data-touch-task]");
  if (touchTask) {
    await api(`/api/v2/tasks/${encodeURIComponent(touchTask.dataset.touchTask)}`, {
      method: "PATCH",
      body: { status: "in_progress", priority: "high" }
    });
    toast("Task updated.");
    await renderView();
    return;
  }
  const download = event.target.closest("[data-download-file]");
  if (download) {
    const data = await api(`/api/v2/files/${encodeURIComponent(download.dataset.downloadFile)}/download`);
    toast(`${data.file.filename} download prepared.`);
    return;
  }
  const deleteFile = event.target.closest("[data-delete-file]");
  if (deleteFile) {
    try {
      await api(`/api/v2/files/${encodeURIComponent(deleteFile.dataset.deleteFile)}`, { method: "DELETE" });
      toast("File deleted.");
    } catch (error) {
      toast(error.message);
    }
    await renderView();
    return;
  }
  const exportReport = event.target.closest("[data-export-report]");
  if (exportReport) {
    await api(`/api/v1/reports/${encodeURIComponent(exportReport.dataset.exportReport)}/export`, {
      method: "POST",
      body: { format: "xlsx" }
    });
    toast("Export queued.");
    await renderView();
    return;
  }
  const toggleIntegration = event.target.closest("[data-toggle-integration]");
  if (toggleIntegration) {
    await api(`/api/v1/integrations/${encodeURIComponent(toggleIntegration.dataset.toggleIntegration)}`, {
      method: "PATCH",
      body: { enabled: false, config: { syncCustomers: false } }
    });
    toast("Integration updated.");
    await renderView();
    return;
  }
  const legacy = event.target.closest("[data-legacy-save-project]");
  if (legacy && legacy.dataset.legacySaveProject) {
    await api(`/api/legacy/v1/projects/${encodeURIComponent(legacy.dataset.legacySaveProject)}/configuration`, {
      method: "PATCH",
      body: { settings: { externalSharing: true }, health: "watch" }
    });
    toast("Configuration saved.");
    await renderView();
  }
}

async function onChange(event) {
  if (event.target.id === "org-select") {
    state.orgId = event.target.value;
    state.selectedProjectId = null;
    state.selectedTeamId = null;
    state.selectedDocumentId = null;
    await renderView();
  }
  if (event.target.id === "account-switcher" && event.target.value) {
    await loginAs(event.target.value);
  }
}

async function onSubmit(event) {
  const form = event.target.closest("form[data-form]");
  if (!form) return;
  event.preventDefault();
  const values = Object.fromEntries(new FormData(form).entries());
  try {
    if (form.dataset.form === "org-setting") {
      await api(`/api/v1/organizations/${encodeURIComponent(state.orgId)}/settings`, {
        method: "PATCH",
        body: {
          settings: {
            sessionTimeoutMinutes: Number(values.sessionTimeoutMinutes),
            defaultProjectVisibility: values.defaultProjectVisibility
          }
        }
      });
      toast("Organization settings saved.");
      await renderView();
    }
    if (form.dataset.form === "webhook") {
      await api("/api/v1/webhooks", {
        method: "POST",
        body: {
          organizationId: state.orgId,
          integrationId: values.integrationId,
          url: values.url,
          events: [values.event]
        }
      });
      toast("Webhook created.");
      await renderView();
    }
    if (form.dataset.form === "api-console") {
      const resultTarget = document.querySelector("#api-console-result");
      const method = values.method;
      const result = await api(`/api/v3/projects/${encodeURIComponent(values.projectId)}`, {
        method,
        headers: { Authorization: `Bearer ${values.token}` },
        body: method === "PATCH" ? { name: values.name } : undefined
      });
      resultTarget.innerHTML = `<pre class="pre">${h(JSON.stringify(result, null, 2))}</pre>`;
    }
    if (form.dataset.form === "email-start") {
      const result = await api("/api/v1/account/email-change/start", {
        method: "POST",
        body: { newEmail: values.newEmail }
      });
      document.querySelector("#settings-result").innerHTML = `<pre class="pre">${h(JSON.stringify(result, null, 2))}</pre>`;
    }
    if (form.dataset.form === "email-verify") {
      const result = await api("/api/v1/account/email-change/verify", {
        method: "POST",
        body: {
          requestId: values.requestId,
          code: values.code,
          userId: values.userId || undefined
        }
      });
      document.querySelector("#settings-result").innerHTML = `<pre class="pre">${h(JSON.stringify(result, null, 2))}</pre>`;
    }
    if (form.dataset.form === "finding") {
      const result = await api("/api/researcher/verify", {
        method: "POST",
        body: values
      });
      document.querySelector("#finding-result").innerHTML = `<pre class="pre">${h(JSON.stringify(result, null, 2))}</pre>`;
      await init();
    }
  } catch (error) {
    const target = form.dataset.form === "finding" ? "#finding-result" : form.dataset.form.startsWith("email") ? "#settings-result" : null;
    if (target && document.querySelector(target)) {
      document.querySelector(target).innerHTML = `<div class="error-box">${h(error.message)}<pre>${h(JSON.stringify(error.data || {}, null, 2))}</pre></div>`;
    } else {
      toast(error.message);
    }
  }
}

async function loginAs(userId) {
  const result = await api("/api/auth/login", { method: "POST", body: { userId } });
  state.me = result.user;
  state.csrfToken = result.csrfToken;
  ensureOrg();
  renderShell();
  await renderView();
}

async function safeApi(path) {
  try {
    return { data: await api(path) };
  } catch (error) {
    return { error };
  }
}

function ensureOrg() {
  const orgs = state.me?.memberships?.map((m) => m.organization) || [];
  if (!orgs.some((org) => org.id === state.orgId)) {
    state.orgId = orgs[0]?.id || null;
  }
}

function currentOrg() {
  return state.me?.memberships?.map((m) => m.organization).find((org) => org.id === state.orgId);
}

function labelForView(view) {
  for (const group of navGroups) {
    const item = group.items.find(([id]) => id === view);
    if (item) return item[2];
  }
  return "Nexora";
}

function metric(label, value) {
  return `<div class="metric"><span class="muted">${h(label)}</span><strong>${h(value)}</strong></div>`;
}

function table(headers, rows) {
  if (!rows.length) return empty("No records.");
  return `<table><thead><tr>${headers.map((header) => `<th>${h(header)}</th>`).join("")}</tr></thead><tbody>${rows
    .map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`)
    .join("")}</tbody></table>`;
}

function projectTable(projects) {
  return table(
    ["Ref", "Name", "Owner", "Health", ""],
    projects.map((p) => [h(p.ref), h(p.name), userChip(p.owner), badge(p.health, p.health === "at_risk" ? "warn" : "ok"), `<button class="row-action" data-open-project="${h(p.id)}">Open</button>`])
  );
}

function taskTable(tasks) {
  return table(
    ["Task", "Assignee", "Status", "Priority", ""],
    tasks.map((t) => [h(t.title), userChip(t.assignee), badge(t.status), badge(t.priority, t.priority === "high" ? "warn" : ""), `<button class="row-action" data-touch-task="${h(t.id)}">Update</button>`])
  );
}

function projectDetail(project) {
  return `
    <div class="panel">
      <h2>${h(project.name)}</h2>
      <p class="muted">${h(project.ref)} · ${h(project.visibility)} · ${h(project.lifecycle)}</p>
      <p>${h(project.summary)}</p>
      <div class="grid cols-3">
        ${metric("Tasks", project.counts.tasks)}
        ${metric("Documents", project.counts.documents)}
        ${metric("Files", project.counts.files)}
      </div>
      <pre class="pre">${h(JSON.stringify(project.settings || {}, null, 2))}</pre>
    </div>`;
}

function list(items) {
  if (!items.length) return empty("No items.");
  return `<div class="stack">${items.map((item) => `<div>${item}</div>`).join("")}</div>`;
}

function badge(value, tone = "") {
  return `<span class="badge ${h(tone)}">${h(value)}</span>`;
}

function userChip(user) {
  if (!user) return "";
  return `<span class="user-chip"><img src="${h(user.avatar)}" alt="" /><span>${h(user.name)}</span></span>`;
}

function empty(message) {
  return `<div class="empty">${h(message)}</div>`;
}

function h(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function currency(cents) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(Number(cents || 0) / 100);
}

function bytes(value) {
  const size = Number(value || 0);
  if (size > 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} MB`;
  if (size > 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${size} B`;
}

function toast(message) {
  const existing = document.querySelector(".toast");
  if (existing) existing.remove();
  const node = document.createElement("div");
  node.className = "toast";
  node.textContent = message;
  document.body.append(node);
  setTimeout(() => node.remove(), 2800);
}
