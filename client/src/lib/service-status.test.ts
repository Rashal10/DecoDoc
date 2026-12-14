import { describe, expect, it } from "vitest";
import { getServiceProblem, problemFromResponse, reportServiceOk, reportServiceProblem } from "./service-status";

describe("problemFromResponse", () => {
  it("recognises the API's database outage code", () => {
    expect(problemFromResponse(503, { error: "DATABASE_UNAVAILABLE" })).toBe("database");
  });

  it("treats a bare 5xx (dev proxy or gateway, no error code) as the API being offline", () => {
    expect(problemFromResponse(500, {})).toBe("offline");
    expect(problemFromResponse(502, null)).toBe("offline");
    expect(problemFromResponse(504, { error: "GATEWAY_TIMEOUT" })).toBe("offline");
  });

  it("leaves real API errors alone", () => {
    expect(problemFromResponse(500, { error: "INTERNAL_ERROR" })).toBeNull();
    expect(problemFromResponse(404, { error: "NOT_FOUND" })).toBeNull();
    expect(problemFromResponse(429, { error: "DAILY_LIMIT" })).toBeNull();
  });
});

describe("service status store", () => {
  it("reports and clears a problem", () => {
    reportServiceProblem("database");
    expect(getServiceProblem()).toBe("database");
    reportServiceOk();
    expect(getServiceProblem()).toBeNull();
  });
});
