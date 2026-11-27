import { describe, expect, it } from "vitest";
import { classifyTable, scopedRoleSql } from "./classify";

describe("database table map", () => {
  it("labels tables from names and columns only", () => {
    const c = (name: string, columns: string[]) => classifyTable({ schema: "public", name, columns }).label;
    expect(c("posts", ["id", "slug", "title", "body", "author_email", "published"])).toBe("content");
    expect(c("projects", ["id", "name", "price_from", "handover"])).toBe("content");
    expect(c("users", ["id", "email", "password_hash"])).toBe("user");
    expect(c("leads", ["id", "email", "message"])).toBe("lead");
    expect(c("orders", ["id", "amount", "card_last4"])).toBe("payment");
    expect(c("enquiries", ["id", "name", "phone"])).toBe("lead");
    expect(c("profiles", ["id", "full_name", "email"])).toBe("user");
    expect(c("schema_migrations", ["version"])).toBe("system");
    expect(c("widgets", ["id", "x"])).toBe("system"); // unknown stays read only
  });

  it("generates a role that can only touch content tables", () => {
    const sql = scopedRoleSql("autopilot_content", ["public.posts", "public.projects"]);
    expect(sql).toContain('grant select, insert, update on "public"."posts" to "autopilot_content";');
    expect(sql).toContain('grant select, insert, update on "public"."projects" to "autopilot_content";');
    expect(sql).not.toMatch(/users|leads|delete|all privileges/);
  });
});
