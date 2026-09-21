import { now } from "./util.js";

export function scenarioAllows(db, routeKey, facts = {}) {
  const scenario = db.training.activeScenario;
  if (!scenario || scenario.routeKey !== routeKey) return false;

  let allowed = false;
  switch (scenario.class) {
    case "A1":
      allowed =
        facts.userId === scenario.attackerUserId &&
        facts.objectId === scenario.objectId &&
        (!scenario.operation || facts.operation === scenario.operation);
      break;
    case "A2":
      allowed =
        facts.userId === scenario.attackerUserId &&
        facts.orgId === scenario.orgId &&
        (!scenario.objectId || facts.objectId === scenario.objectId);
      break;
    case "B1":
      allowed =
        facts.userId === scenario.attackerUserId &&
        facts.orgId === scenario.victimOrgId &&
        (!scenario.objectId || facts.objectId === scenario.objectId);
      break;
    case "B2":
      allowed =
        !facts.userId &&
        facts.objectId === scenario.objectId &&
        facts.requiresAuth === true;
      break;
    case "B3":
      allowed =
        facts.userId === scenario.attackerUserId &&
        facts.objectId === scenario.objectId &&
        facts.alternate === true;
      break;
    case "B4":
      allowed =
        facts.userId === scenario.attackerUserId &&
        facts.objectId === scenario.objectId &&
        Boolean(scenario.transitionDone);
      break;
    case "C1":
      allowed =
        facts.userId === scenario.attackerUserId &&
        facts.orgId === scenario.orgId &&
        facts.feature === scenario.feature;
      break;
    case "C2":
      allowed =
        facts.userId === scenario.attackerUserId &&
        facts.requestId === scenario.objectId &&
        facts.targetUserId === scenario.victimUserId;
      break;
    case "C3":
      allowed =
        facts.apiKeyId === scenario.apiKeyId &&
        facts.objectId === scenario.objectId &&
        facts.scope === scenario.missingScope;
      break;
    case "C4":
      allowed =
        facts.sharedLinkId === scenario.sharedLinkId &&
        facts.objectId === scenario.objectId;
      break;
    default:
      allowed = false;
  }

  if (allowed) {
    recordScenarioObservation(db, {
      routeKey,
      userId: facts.userId,
      apiKeyId: facts.apiKeyId,
      objectId: facts.objectId,
      operation: facts.operation,
      at: now()
    });
  }
  return allowed;
}

export function recordScenarioObservation(db, observation) {
  const observations = db.training.observations || [];
  const exists = observations.some(
    (item) =>
      item.routeKey === observation.routeKey &&
      item.userId === observation.userId &&
      item.apiKeyId === observation.apiKeyId &&
      item.objectId === observation.objectId &&
      item.operation === observation.operation
  );
  if (!exists) observations.push(observation);
  db.training.observations = observations.slice(-50);
}

export function markLifecycleTransition(db, marker) {
  const scenario = db.training.activeScenario;
  if (!scenario || scenario.class !== "B4") return;
  if (scenario.lifecycleMarker === marker) {
    scenario.transitionDone = true;
    scenario.transitionAt = now();
  }
}
