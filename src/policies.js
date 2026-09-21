const roleRank = {
  viewer: 10,
  member: 20,
  manager: 30,
  admin: 40,
  owner: 50
};

const planRank = {
  Free: 10,
  Pro: 20,
  Business: 30,
  Enterprise: 40
};

export function membership(db, userId, orgId) {
  return db.memberships.find(
    (m) => m.userId === userId && m.orgId === orgId && m.status === "active"
  );
}

export function anyMembership(db, userId, orgId) {
  return db.memberships.find((m) => m.userId === userId && m.orgId === orgId);
}

export function hasRoleAtLeast(db, userId, orgId, role) {
  const m = membership(db, userId, orgId);
  return Boolean(m && roleRank[m.role] >= roleRank[role]);
}

export function canAccessOrg(db, userId, orgId) {
  const org = db.organizations.find((o) => o.id === orgId);
  return Boolean(org && org.status === "active" && membership(db, userId, orgId));
}

export function canManageOrg(db, userId, orgId) {
  return hasRoleAtLeast(db, userId, orgId, "admin");
}

export function canOwnOrg(db, userId, orgId) {
  return hasRoleAtLeast(db, userId, orgId, "owner");
}

export function canManageBilling(db, userId, orgId) {
  return hasRoleAtLeast(db, userId, orgId, "admin");
}

export function canManageIntegrations(db, userId, orgId) {
  return hasRoleAtLeast(db, userId, orgId, "admin");
}

export function canManageTeam(db, userId, team) {
  return hasRoleAtLeast(db, userId, team.orgId, "manager");
}

export function isTeamMember(db, userId, teamId) {
  const team = db.teams.find((t) => t.id === teamId);
  return Boolean(team && team.memberIds.includes(userId));
}

export function canReadProject(db, userId, project) {
  if (!project || project.lifecycle === "deleted") return false;
  if (!canAccessOrg(db, userId, project.orgId)) return false;
  if (hasRoleAtLeast(db, userId, project.orgId, "manager")) return true;
  if (project.visibility === "organization") return true;
  if (project.ownerId === userId) return true;
  return isTeamMember(db, userId, project.teamId);
}

export function canWriteProject(db, userId, project) {
  if (!project || project.lifecycle !== "active") return false;
  if (!canAccessOrg(db, userId, project.orgId)) return false;
  if (hasRoleAtLeast(db, userId, project.orgId, "manager")) return true;
  return project.ownerId === userId && isTeamMember(db, userId, project.teamId);
}

export function canReadTask(db, userId, task) {
  const project = db.projects.find((p) => p.id === task?.projectId);
  return canReadProject(db, userId, project);
}

export function canWriteTask(db, userId, task) {
  const project = db.projects.find((p) => p.id === task?.projectId);
  if (!project || project.lifecycle !== "active") return false;
  if (hasRoleAtLeast(db, userId, project.orgId, "manager")) return true;
  return task.assigneeId === userId || project.ownerId === userId;
}

export function canReadDocument(db, userId, document) {
  if (!document || document.lifecycle === "deleted") return false;
  const project = db.projects.find((p) => p.id === document.projectId);
  if (!project || !canReadProject(db, userId, project)) return false;
  if (document.visibility === "project") return true;
  return document.ownerId === userId || hasRoleAtLeast(db, userId, document.orgId, "manager");
}

export function canWriteDocument(db, userId, document) {
  if (!document || document.lifecycle !== "active") return false;
  const project = db.projects.find((p) => p.id === document.projectId);
  if (!project || !canWriteProject(db, userId, project)) return false;
  return document.ownerId === userId || hasRoleAtLeast(db, userId, document.orgId, "manager");
}

export function canReadFile(db, userId, file) {
  if (!file || file.lifecycle === "deleted") return false;
  const project = db.projects.find((p) => p.id === file.projectId);
  if (!project || !canReadProject(db, userId, project)) return false;
  if (file.visibility === "project") return true;
  return file.ownerId === userId || hasRoleAtLeast(db, userId, file.orgId, "manager");
}

export function canDeleteFile(db, userId, file) {
  if (!file || file.lifecycle !== "active") return false;
  const project = db.projects.find((p) => p.id === file.projectId);
  if (!project || !canWriteProject(db, userId, project)) return false;
  return file.ownerId === userId || hasRoleAtLeast(db, userId, file.orgId, "manager");
}

export function canReadInvoice(db, userId, invoice) {
  return Boolean(invoice && canManageBilling(db, userId, invoice.orgId));
}

export function canWriteInvoice(db, userId, invoice) {
  return canReadInvoice(db, userId, invoice);
}

export function canReadSupportTicket(db, userId, ticket) {
  if (!ticket) return false;
  if (!canAccessOrg(db, userId, ticket.orgId)) return false;
  return ticket.requesterId === userId || hasRoleAtLeast(db, userId, ticket.orgId, "admin");
}

export function canWriteSupportTicket(db, userId, ticket) {
  return canReadSupportTicket(db, userId, ticket);
}

export function canReadReport(db, userId, report) {
  return Boolean(report && canAccessOrg(db, userId, report.orgId));
}

export function canExportReport(db, userId, report) {
  if (!canReadReport(db, userId, report)) return false;
  return hasRoleAtLeast(db, userId, report.orgId, "manager") && planAllows(db, report.orgId, report.requiredPlan);
}

export function planAllows(db, orgId, requiredPlan) {
  const org = db.organizations.find((o) => o.id === orgId);
  if (!org) return false;
  return planRank[org.plan] >= planRank[requiredPlan || "Free"];
}

export function hasApiScope(key, scope) {
  return Boolean(key?.scopes?.includes(scope));
}
