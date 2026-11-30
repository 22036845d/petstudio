import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";
const crons = cronJobs();
crons.interval("Bounded incremental order and inbox sync", { minutes: 5 }, internal.sync.tick, {});
export default crons;
