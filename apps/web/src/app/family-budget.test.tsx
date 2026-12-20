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
  expect(screen.queryByText("4,777円")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /ひとり分/ }));
  expect(screen.getByText("4,777円")).toBeTruthy();
  expect(screen.getByText("1,592円")).toBeTruthy();
  expect(screen.getByText("5,000円")).toBeTruthy();
  expect(screen.getByText("56円")).toBeTruthy();
  expect(screen.getByText("167円")).toBeTruthy();
  expect(screen.getByText("57円")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "全額" }));
  expect(screen.getByText("9,555円")).toBeTruthy();
});

it.each([
  [-1, "-1円", "0円"],
  [-3, "-2円", "0円"],
  [1, "0円", "0円"],
  [3, "1円", "1円"],
  [-0, "0円", "0円"],
  [null, "未確認", "未確認"],
] as const)(
  "never overstates the available share for a balance of %s",
  (balance, expected, daily) => {
    const { container } = render(
      <FamilyBudget
        family={{
          cap: 101,
          ordinary: balance === null ? null : 100 - balance,
          buffer: 1,
          special: 0,
          balance,
          coverage: null,
        }}
        remainingDays={1}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /ひとり分/ }));
    expect(screen.getByText("実質残額").nextElementSibling?.textContent).toBe(expected);
    expect(screen.getByText("今日〜月末の1日上限").nextElementSibling?.textContent).toBe(daily);
    expect(container.textContent).not.toContain("-0円");
  },
);
