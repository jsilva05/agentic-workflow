import { journey } from "./sdk";

journey("the saved count shows at launch", { fixtures: "counter-loads-7" }, async (app) => {
  await app.precondition("Counter", (s) => s.loading === false && s.count === 7 && s.error === null);
});

journey("a failed load says so", { fixtures: "counter-load-fails" }, async (app) => {
  await app.precondition("Counter", (s) => s.loading === false && s.count === 0 && s.error === "Couldn't load your count.");
});
