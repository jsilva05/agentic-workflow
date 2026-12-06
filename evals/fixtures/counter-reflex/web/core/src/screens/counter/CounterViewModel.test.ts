import { describe, expect, it } from "bun:test";
import type { CounterStore } from "../../services/CounterStore";
import { CounterViewModel } from "./CounterViewModel";

const saves = (fail = false) => {
  const sent: number[] = [];
  const store: CounterStore = { save: async (n) => { sent.push(n); if (fail) throw new Error("down"); } };
  return { store, sent };
};

describe("CounterViewModel", () => {
  it("counts up and down, not below zero", () => {
    const vm = new CounterViewModel(saves().store);
    vm.send({ type: "Decrement" });
    expect(vm.state).toMatchObject({ count: 0, canDecrement: false });
    vm.send({ type: "Increment" });
    expect(vm.state).toMatchObject({ count: 1, canDecrement: true });
  });

  it("refuses a negative count", () => {
    const vm = new CounterViewModel(saves().store, 3);
    vm.send({ type: "SetCount", count: -1 });
    expect(vm.state).toMatchObject({ count: 3, error: "Count can't be negative" });
  });

  it("saves the count", async () => {
    const { store, sent } = saves();
    const vm = new CounterViewModel(store, 4);
    vm.send({ type: "Save" });
    expect(vm.state.saving).toBe(true);
    await vm.settled();
    expect(vm.state).toMatchObject({ saving: false, error: null });
    expect(sent).toEqual([4]);
  });

  it("says when a save fails", async () => {
    const vm = new CounterViewModel(saves(true).store, 2);
    vm.send({ type: "Save" });
    await vm.settled();
    expect(vm.state).toMatchObject({ count: 2, saving: false, error: "Couldn't save. Try again." });
  });
});
