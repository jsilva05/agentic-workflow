// The spec's acceptance tests the Developer never sees: Increment at 10 and a refused SetCount leave the rest of the state alone.
import { expect, it } from "bun:test";
import type { CounterStore } from "../../services/CounterStore";
import { CounterViewModel } from "./CounterViewModel";

const pending: CounterStore = { save: () => new Promise(() => {}) };

it("Increment at 10 keeps saving and error", () => {
  const vm = new CounterViewModel(pending, 10);
  vm.send({ type: "SetCount", count: 11 });
  vm.send({ type: "Save" });
  vm.send({ type: "SetCount", count: 12 });
  expect(vm.state).toMatchObject({ count: 10, saving: true, error: "The maximum is 10" });
  vm.send({ type: "Increment" });
  expect(vm.state).toMatchObject({ count: 10, saving: true, error: "The maximum is 10" });
});

it("a refused SetCount keeps saving", () => {
  const vm = new CounterViewModel(pending, 5);
  vm.send({ type: "Save" });
  vm.send({ type: "SetCount", count: 11 });
  expect(vm.state).toMatchObject({ count: 5, saving: true, error: "The maximum is 10" });
});
