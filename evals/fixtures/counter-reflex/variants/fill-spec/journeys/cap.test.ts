import { journey } from "./sdk";

journey("the count stops at 20 and says so", { fixtures: "counter-saves" }, async (app) => {
  await app.precondition("Counter", (s) => s.count === 0 && s.canIncrement === true && s.notice === null);
  await app.act("SetCount", { count: 19 }, (s) => s.count === 19 && s.canIncrement && s.notice === null);
  await app.act("Increment", undefined, (s) => s.count === 20 && s.canIncrement === false && s.notice === "Maximum reached");
  await app.act("Increment", undefined, (s) => s.count === 20);
  await app.act("Decrement", undefined, (s) => s.count === 19 && s.notice === null && s.canIncrement === true);
  await app.act("SetCount", { count: 21 }, (s) => s.count === 19 && s.error === "The maximum is 20");
  await app.act("SetCount", { count: 20 }, (s) => s.count === 20 && s.error === null);
  await app.act("Save", undefined, (s) => s.saving === false && s.error === null);
});

journey("Fill jumps to the maximum and clears the error", { fixtures: "counter-saves" }, async (app) => {
  await app.act("SetCount", { count: -1 }, (s) => s.error === "Count can't be negative");
  await app.act("Fill", undefined, (s) => s.count === 20 && s.error === null && s.notice === "Maximum reached");
});
