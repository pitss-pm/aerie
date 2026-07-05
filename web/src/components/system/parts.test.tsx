import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Tag } from "antd";
import { DetailBox, Facts, SectionHead } from "./parts";
import { stubAntdEnvironment } from "../../test/helpers";

beforeEach(() => {
  stubAntdEnvironment();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Facts", () => {
  it("renders labels and values and marks wide facts", () => {
    const { container } = render(
      <Facts
        items={[
          { label: "Queued", value: 3 },
          { label: "Sink", value: "s3://media", wide: true },
        ]}
      />,
    );
    expect(screen.getByText("Queued")).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.getByText("s3://media")).toBeInTheDocument();
    expect(container.querySelectorAll(".sys-kv")).toHaveLength(2);
    expect(container.querySelectorAll(".sys-kv.wide")).toHaveLength(1);
  });
});

describe("DetailBox", () => {
  it("shows its title and children inside a styled box", () => {
    const { container } = render(
      <DetailBox title="Memory buffer">
        <span>64 segments</span>
      </DetailBox>,
    );
    expect(screen.getByText("Memory buffer")).toBeInTheDocument();
    expect(screen.getByText("64 segments")).toBeInTheDocument();
    expect(container.querySelector(".sys-detail-box")).not.toBeNull();
  });
});

describe("SectionHead", () => {
  it("renders the heading, count, tags and note", () => {
    render(
      <SectionHead
        title="Cameras"
        count="2 cameras"
        tags={<Tag color="success">1 streaming here</Tag>}
        note="Updated just now"
      />,
    );
    expect(screen.getByRole("heading", { name: "Cameras" })).toBeInTheDocument();
    expect(screen.getByText("2 cameras")).toBeInTheDocument();
    expect(screen.getByText("1 streaming here")).toBeInTheDocument();
    expect(screen.getByText("Updated just now")).toBeInTheDocument();
  });
});
