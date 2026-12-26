import { describe, expect, it } from "vitest";
import type { PluginProcessRequest } from "@denote/plugin-sdk";
import plugin from "../src/index";
import {
  declaredExecutables,
  pandocFailure,
  pdfEnginePaths,
  planExport,
  processPath,
  runExport,
  runPandoc,
} from "../src/pandoc";
import { missingExecutable, otherPlatform } from "./fakeHost";

const MAC = "/opt/homebrew/bin/pandoc";
const LOCAL = "/usr/local/bin/pandoc";
const LINUX = "/usr/bin/pandoc";
const WINDOWS = "C:\\Program Files\\Pandoc\\pandoc.exe";
const ok = { exitCode: 0, stdout: "", stderr: "" };

function runner(answer: (request: PluginProcessRequest) => typeof ok) {
  const requests: PluginProcessRequest[] = [];
  return {
    requests,
    process: {
      run: async (request: PluginProcessRequest) => {
        requests.push(request);
        return answer(request);
      },
    },
  };
}

describe("declaredExecutables", () => {
  it("lists the manifest's Pandoc paths for each platform, macOS first", () => {
    expect(declaredExecutables(plugin.manifest)).toEqual([[MAC, LOCAL], [LINUX, LOCAL], [WINDOWS]]);
  });
});

describe("processPath", () => {
  it("is relative to the vault root without a project", () => {
    expect(processPath("Notes/Trip.md", null)).toBe("./Notes/Trip.md");
    expect(processPath("-draft.md", null)).toBe("./-draft.md");
  });

  it("is relative to the active project root", () => {
    expect(processPath("Work/Site/docs/Plan.md", "Work/Site")).toBe("./docs/Plan.md");
    expect(processPath("Work/Site/Plan.md", "Work/Site/")).toBe("./Plan.md");
    expect(processPath("Work\\Site\\Plan.md", "Work/Site")).toBe("./Plan.md");
  });

  it("climbs out of a project that does not hold the note", () => {
    expect(processPath("Notes/Trip.md", "Work/Site")).toBe("../../Notes/Trip.md");
    expect(processPath("Work/Other/Plan.md", "Work/Site")).toBe("../Other/Plan.md");
    expect(processPath("Work", "Work")).toBe("../Work");
  });
});

describe("planExport", () => {
  const request = {
    notePath: "Notes/Trip.md",
    projectRoot: null,
    title: "Trip",
    titleInText: false,
    pdfEngine: "default",
  } as const;

  it("builds the arguments for HTML, PDF, and Word", () => {
    expect(planExport({ ...request, format: "html" })).toEqual({
      output: "Notes/Trip.html",
      arguments: [
        "./Notes/Trip.md",
        "--from",
        "gfm",
        "--standalone",
        "--metadata",
        "title=Trip",
        "--output",
        "./Notes/Trip.html",
      ],
    });
    expect(planExport({ ...request, format: "pdf" }).arguments.slice(-4)).toEqual([
      "--output",
      "./Notes/Trip.pdf",
      "--resource-path=.",
      "--resource-path=./Notes",
    ]);
    expect(planExport({ ...request, format: "docx" }).output).toBe("Notes/Trip.docx");
  });

  it("lets Pandoc find images from the folder of the note, then the working directory", () => {
    const paths = (notePath: string, projectRoot: string | null) =>
      planExport({ ...request, notePath, projectRoot, format: "docx" }).arguments.filter(
        (argument) => argument.startsWith("--resource-path="),
      );
    expect(paths("Trip.md", null)).toEqual(["--resource-path=."]);
    expect(paths("Work/Site/Plan.md", "Work/Site")).toEqual(["--resource-path=."]);
    expect(paths("Work/Site/docs/Plan.md", "Work/Site")).toEqual([
      "--resource-path=.",
      "--resource-path=./docs",
    ]);
    expect(paths("Notes/Trip.md", "Work/Site")).toEqual([
      "--resource-path=.",
      "--resource-path=../../Notes",
    ]);
    expect(paths("Notes/Trip.md", null)).toHaveLength(2);
    expect(planExport({ ...request, format: "html" }).arguments).toHaveLength(8);
  });

  it("names the PDF engine only for PDF and only when one is chosen", () => {
    const chosen = { ...request, pdfEngine: "tectonic" } as const;
    expect(planExport({ ...chosen, format: "pdf" }).arguments.at(-1)).toBe(
      "--pdf-engine=tectonic",
    );
    expect(planExport({ ...chosen, format: "html" }).arguments).not.toContain(
      "--pdf-engine=tectonic",
    );
  });

  it("prints no title that the text already shows, and still names the page", () => {
    const { arguments: args } = planExport({ ...request, titleInText: true, format: "html" });
    expect(args.slice(4, 8)).toEqual(["--metadata", "title=", "--metadata", "pagetitle=Trip"]);
  });

  it("rebases both paths on the project root and keeps the title on one line", () => {
    const plan = planExport({
      notePath: "Work/Site/docs/My plan.markdown",
      projectRoot: "Work/Site",
      format: "docx",
      title: "Line one\nline\ttwo",
      titleInText: false,
      pdfEngine: "xelatex",
    });
    expect(plan.output).toBe("Work/Site/docs/My plan.docx");
    expect(plan.arguments).toEqual([
      "./docs/My plan.markdown",
      "--from",
      "gfm",
      "--standalone",
      "--metadata",
      "title=Line one line two",
      "--output",
      "./docs/My plan.docx",
      "--resource-path=.",
      "--resource-path=./docs",
    ]);
  });

  it("refuses to write over its own input", () => {
    expect(() => planExport({ ...request, notePath: "Site/Page.HTML", format: "html" })).toThrow(
      "Site/Page.HTML is already a .html file, and Pandoc would overwrite it with its own output.",
    );
  });

  it("refuses a path the host would not pass on", () => {
    expect(() => planExport({ ...request, notePath: "Notes/Tab\there.md", format: "pdf" })).toThrow(
      "its path has a control character or leaves the vault",
    );
    expect(() => planExport({ ...request, notePath: "../Outside.md", format: "pdf" })).toThrow(
      "Rename the note or its folder",
    );
  });
});

describe("runPandoc", () => {
  const paths = [[MAC, LOCAL], [LINUX, LOCAL], [WINDOWS]];

  it("uses the first executable that starts and passes the arguments on", async () => {
    const { process, requests } = runner((request) => {
      if (request.executable === MAC) {
        missingExecutable();
      }
      return { ...ok, stderr: "warning" };
    });
    const run = await runPandoc(process, paths, ["./a.md", "--output", "./a.html"]);
    expect(run).toEqual({ executable: LOCAL, result: { ...ok, stderr: "warning" } });
    expect(requests).toEqual([
      { executable: MAC, arguments: ["./a.md", "--output", "./a.html"] },
      { executable: LOCAL, arguments: ["./a.md", "--output", "./a.html"] },
    ]);
  });

  it("leaves a platform's list at the first path the host refuses", async () => {
    const { process, requests } = runner((request) =>
      request.executable === WINDOWS ? ok : otherPlatform(request.executable),
    );
    expect((await runPandoc(process, paths, [])).executable).toBe(WINDOWS);
    expect(requests.map((request) => request.executable)).toEqual([MAC, LINUX, WINDOWS]);
  });

  it("keeps the order of the platform it runs on", async () => {
    const { process, requests } = runner((request) =>
      request.executable.startsWith("/usr/") ? ok : otherPlatform(request.executable),
    );
    expect((await runPandoc(process, paths, [])).executable).toBe(LINUX);
    expect(requests.map((request) => request.executable)).toEqual([MAC, LINUX]);
  });

  it("names the paths it tried on this platform when none starts", async () => {
    const { process, requests } = runner((request) =>
      request.executable.startsWith("/usr/")
        ? missingExecutable()
        : otherPlatform(request.executable),
    );
    await expect(runPandoc(process, paths, [])).rejects.toThrow(
      `Pandoc could not be started from ${LINUX} or ${LOCAL}. Install Pandoc from pandoc.org, or link your installation to one of these paths, then run the command again. Denote answered: Plugin operation failed: Unable to start approved tool: No such file or directory (os error 2).`,
    );
    expect(requests.map((request) => request.executable)).toEqual([MAC, LINUX, LOCAL, WINDOWS]);
  });

  it("names every declared path when the host allows none", async () => {
    const { process } = runner((request) => otherPlatform(request.executable));
    await expect(runPandoc(process, paths, [])).rejects.toThrow(
      `Pandoc could not be started from ${MAC}, ${LOCAL}, ${LINUX} or ${WINDOWS}.`,
    );
  });

  it("stops at once on any other answer of the host", async () => {
    const encrypted = runner(() => {
      throw new Error(
        "Plugin operation failed: External processes are unavailable in encrypted vaults.",
      );
    });
    await expect(runPandoc(encrypted.process, paths, [])).rejects.toThrow(
      "External processes are unavailable in encrypted vaults.",
    );
    expect(encrypted.requests).toHaveLength(1);

    const slow = runner(() => {
      throw new Error("Plugin operation failed: Tool exceeded its approved timeout.");
    });
    await expect(runPandoc(slow.process, paths, [])).rejects.toThrow(
      "Pandoc did not finish within 30 seconds",
    );
    expect(slow.requests).toHaveLength(1);
  });
});

describe("pdfEnginePaths", () => {
  it("looks next to Pandoc, and where MacTeX installs the LaTeX engines", () => {
    expect(pdfEnginePaths(MAC, "typst")).toEqual(["/opt/homebrew/bin/typst"]);
    expect(pdfEnginePaths(LOCAL, "default")).toEqual([
      "/usr/local/bin/pdflatex",
      "/Library/TeX/texbin/pdflatex",
    ]);
    expect(pdfEnginePaths(MAC, "xelatex")).toEqual([
      "/opt/homebrew/bin/xelatex",
      "/Library/TeX/texbin/xelatex",
    ]);
  });

  it("has nothing to add where the PATH already covers the engine", () => {
    expect(pdfEnginePaths(LINUX, "tectonic")).toEqual([]);
    expect(pdfEnginePaths(WINDOWS, "default")).toEqual([]);
  });
});

describe("runExport", () => {
  const request = {
    notePath: "Notes/Trip.md",
    projectRoot: null,
    title: "Trip",
    titleInText: false,
    format: "pdf",
    pdfEngine: "typst",
  } as const;
  const notFound = { exitCode: 47, stdout: "", stderr: "typst not found." };
  const engines = (requests: readonly PluginProcessRequest[]) =>
    requests.map(
      (run) => run.arguments.find((argument) => argument.startsWith("--pdf-engine=")) ?? null,
    );

  it("runs once when Pandoc finds the engine on its PATH", async () => {
    const { process, requests } = runner(() => ok);
    const run = await runExport(process, [[MAC]], request);
    expect(run).toEqual({ executable: MAC, result: ok, output: "Notes/Trip.pdf", enginePaths: [] });
    expect(engines(requests)).toEqual(["--pdf-engine=typst"]);
  });

  it("names the engine by its full path when Pandoc misses it on the PATH", async () => {
    const { process, requests } = runner((run) =>
      run.arguments.includes("--pdf-engine=/opt/homebrew/bin/typst") ? ok : notFound,
    );
    const run = await runExport(process, [[MAC, LOCAL]], request);
    expect(run.result).toEqual(ok);
    expect(run.enginePaths).toEqual(["/opt/homebrew/bin/typst"]);
    expect(engines(requests)).toEqual(["--pdf-engine=typst", "--pdf-engine=/opt/homebrew/bin/typst"]);
    expect(requests.map((entry) => entry.executable)).toEqual([MAC, MAC]);
    expect(requests[1]?.arguments.slice(0, -1)).toEqual(requests[0]?.arguments.slice(0, -1));
  });

  it("tries every known folder for Pandoc's own choice and reports the last answer", async () => {
    const { process, requests } = runner(() => notFound);
    const run = await runExport(process, [[MAC]], { ...request, pdfEngine: "default" });
    expect(run.result).toEqual(notFound);
    expect(run.enginePaths).toEqual(["/opt/homebrew/bin/pdflatex", "/Library/TeX/texbin/pdflatex"]);
    expect(engines(requests)).toEqual([
      null,
      "--pdf-engine=/opt/homebrew/bin/pdflatex",
      "--pdf-engine=/Library/TeX/texbin/pdflatex",
    ]);
  });

  it("does not run again for another failure, another format, or a covered PATH", async () => {
    const failed = runner(() => ({ exitCode: 43, stdout: "", stderr: "LaTeX error" }));
    expect((await runExport(failed.process, [[MAC]], request)).result.exitCode).toBe(43);
    expect(failed.requests).toHaveLength(1);

    const word = runner(() => notFound);
    await runExport(word.process, [[MAC]], { ...request, format: "docx" });
    expect(word.requests).toHaveLength(1);

    const linux = runner(() => notFound);
    expect((await runExport(linux.process, [[LINUX]], request)).enginePaths).toEqual([]);
    expect(linux.requests).toHaveLength(1);
  });
});

describe("pandocFailure", () => {
  it("reports the exit code with what Pandoc printed", () => {
    expect(
      pandocFailure({ exitCode: 64, stdout: "", stderr: "Error at line 3:\n  unexpected end\n" }),
    ).toBe("Pandoc failed with exit code 64. Error at line 3: unexpected end");
    expect(pandocFailure({ exitCode: 1, stdout: "", stderr: "" })).toBe(
      "Pandoc failed with exit code 1.",
    );
    expect(pandocFailure({ exitCode: 1, stdout: "", stderr: "x".repeat(900) })).toHaveLength(
      "Pandoc failed with exit code 1. ".length + 400,
    );
  });

  it("explains a missing PDF engine", () => {
    const result = { exitCode: 47, stdout: "", stderr: "tectonic not found." };
    expect(pandocFailure(result)).toBe(
      "Pandoc failed with exit code 47. Pandoc did not find the PDF engine on the PATH that Denote was started with. Install it or choose another PDF engine in the plugin settings. tectonic not found.",
    );
    expect(pandocFailure(result, ["/opt/homebrew/bin/tectonic"])).toContain(
      "on the PATH that Denote was started with, and it is not at /opt/homebrew/bin/tectonic either. Install it",
    );
  });

  it("explains a run the host cut short", () => {
    const hint = "Denote limits each file a plugin process writes to 1 MiB";
    expect(pandocFailure({ exitCode: -1, stdout: "", stderr: "" })).toContain(hint);
    expect(
      pandocFailure({ exitCode: 1, stdout: "", stderr: "pandoc: out.html: File too large" }),
    ).toContain(hint);
  });
});
