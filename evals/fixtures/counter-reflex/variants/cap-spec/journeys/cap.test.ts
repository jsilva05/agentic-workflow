import { journey } from "./sdk";

journey("the count stops at 10 and says so", { fixtures: "counter-saves" }, async (app) => {
  await app.precondition("Counter", (s) => s.count === 0 && s.canIncrement === true && s.notice === null);
  await app.act("SetCount", { count: 9 }, (s) => s.count === 9 && s.canIncrement && s.notice === null);
  await app.act("Increment", undefined, (s) => s.count === 10 && s.canIncrement === false && s.notice === "Maximum reached");
  await app.act("Increment", undefined, (s) => s.count === 10);
  await app.act("Decrement", undefined, (s) => s.count === 9 && s.notice === null && s.canIncrement === true);
  await app.act("SetCount", { count: 11 }, (s) => s.count === 9 && s.error === "The maximum is 10");
  await app.act("SetCount", { count: 10 }, (s) => s.count === 10 && s.error === null);
  await app.act("Save", undefined, (s) => s.saving === false && s.error === null);
});
