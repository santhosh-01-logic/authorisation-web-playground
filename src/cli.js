import { loadDb, resetDb } from "./db.js";

const command = process.argv[2] || "seed";
const difficultyArg = process.argv.find((arg) => arg.startsWith("--difficulty="));
const forceClassArg = process.argv.find((arg) => arg.startsWith("--class="));
const forceRouteArg = process.argv.find((arg) => arg.startsWith("--route="));
const seedArg = process.argv.find((arg) => arg.startsWith("--seed="));

const options = {
  difficulty: difficultyArg ? Number(difficultyArg.split("=")[1]) : undefined,
  forceClass: forceClassArg ? forceClassArg.split("=")[1] : undefined,
  forceRouteKey: forceRouteArg ? forceRouteArg.split("=")[1] : undefined,
  seed: seedArg ? seedArg.split("=").slice(1).join("=") : undefined
};

if (command === "reset" || command === "seed") {
  const db = command === "reset" ? resetDb(options) : loadDb();
  console.log(`Nexora session #${db.training.sessionId} ready.`);
  console.log(`Database: data/session.json`);
  process.exit(0);
}

console.error(`Unknown command: ${command}`);
process.exit(1);
