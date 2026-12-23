import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import PersonCount from "./PersonCount";

describe("PersonCount", () => {
  it("shows nothing when nobody is in view", () => {
    expect(render(<PersonCount />).container).toBeEmptyDOMElement();
    expect(render(<PersonCount count={0} />).container).toBeEmptyDOMElement();
  });

  it("names one person in the singular", () => {
    render(<PersonCount count={1} />);
    const chip = screen.getByRole("img", { name: "1 person in view" });
    expect(chip).toHaveTextContent("1");
    expect(chip).toHaveAttribute("title", "1 person in view");
  });

  it("names several people in the plural", () => {
    render(<PersonCount count={3} />);
    expect(screen.getByRole("img", { name: "3 people in view" })).toHaveTextContent("3");
  });

  it("marks a count that may be higher with a +", () => {
    const { rerender } = render(<PersonCount count={2} atLeast />);
    const chip = screen.getByRole("img", { name: "at least 2 people in view" });
    expect(chip).toHaveTextContent("2+");
    expect(chip).toHaveAttribute("title", "at least 2 people in view");

    rerender(<PersonCount count={1} atLeast />);
    expect(screen.getByRole("img", { name: "at least 1 person in view" })).toHaveTextContent("1+");
  });

  it("shows nothing for a possible count of zero", () => {
    expect(render(<PersonCount count={0} atLeast />).container).toBeEmptyDOMElement();
  });
});
