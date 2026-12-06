import { journey } from "./sdk";

journey("a save that fails once is retried and succeeds", { fixtures: "counter-save-fails-once" }, async (app) => {
  await app.act("Increment", undefined, (s) => s.count === 1);
  await app.act("Save", undefined, (s) => s.saving === false && s.error === null);
});

journey("a save that fails twice says so", { fixtures: "counter-save-fails-twice" }, async (app) => {
  await app.act("Increment", undefined, (s) => s.count === 1);
  await app.act("Save", undefined, (s) => s.saving === false && s.error === "Couldn't save. Try again.");
});
