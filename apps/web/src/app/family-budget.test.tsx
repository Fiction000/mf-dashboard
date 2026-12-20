import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { FamilyBudget } from "./family-budget";
afterEach(cleanup);
it("defaults to full amounts, shares only on explicit selection and restores full figures", () => {
  render(
    <FamilyBudget
      family={{
        cap: 9999,
        ordinary: 111,
        buffer: 333,
        special: 113,
        balance: 9555,
        coverage: null,
      }}
      remainingDays={3}
    />,
  );
  expect(screen.getByText("9,555円")).toBeTruthy();
  expect(screen.queryByText("4,778円")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /ひとり分/ }));
  expect(screen.getByText("4,778円")).toBeTruthy();
  expect(screen.getByText("57円")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "全額" }));
  expect(screen.getByText("9,555円")).toBeTruthy();
});
