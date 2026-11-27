"use client";
import { useState, useTransition } from "react";
import { Copy } from "lucide-react";
import {
  connectDatabase,
  readDatabaseTables,
  saveTableMap,
} from "@/app/(app)/onboarding/[org]/[siteId]/actions";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import type { MappedTable, TableLabel } from "./types";

const LABELS: { value: TableLabel; label: string }[] = [
  { value: "content", label: "Content (agents may write)" },
  { value: "user", label: "Users (never touched)" },
  { value: "lead", label: "Leads (never touched)" },
  { value: "payment", label: "Payments (never touched)" },
  { value: "system", label: "System (never touched)" },
];

const CONTROL =
  "h-11 w-full rounded-[8px] border border-line bg-surface-2 px-3 text-[16px] placeholder:text-muted focus:border-line-strong md:h-9 md:text-[14px]";

/**
 * Database connection, step by step (spec section 11, "map first, write later"): connection string into the
 * vault, table and column names read on the server, the owner confirms which tables are content, then the
 * exact SQL for a least privilege role.
 */
export function DatabaseMap({
  org,
  siteId,
  canEdit,
  saved,
}: {
  org: string;
  siteId: string;
  canEdit: boolean;
  saved: MappedTable[];
}) {
  const [tables, setTables] = useState<MappedTable[]>(saved);
  const [sql, setSql] = useState<string | null>(null);
  const [replacing, setReplacing] = useState(saved.length === 0);
  const [pending, start] = useTransition();
  const toast = useToast();

  const update = (table: string, patch: Partial<MappedTable>) =>
    setTables((list) => list.map((t) => (t.table === table ? { ...t, ...patch } : t)));

  return (
    <div className="flex flex-col gap-5">
      {replacing ? (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const data = new FormData(form);
            const connectionString = String(data.get("connection") ?? "");
            const schemas = String(data.get("schemas") ?? "");
            start(async () => {
              const res = await connectDatabase(org, siteId, { connectionString, schemas });
              if (!res.ok) {
                toast.show({ message: res.error, tone: "error" });
                return;
              }
              form.reset();
              setTables(res.tables);
              setSql(null);
              setReplacing(false);
              toast.show({
                message: `Connection string stored in the vault. ${res.tables.length} tables found.`,
              });
            });
          }}
        >
          <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-[14px] text-muted">
            <li>
              Paste a connection string that can read your table list. We read table and column names only.
            </li>
            <li>Confirm which tables hold content. Users, leads and payments are never touched.</li>
            <li>
              Run the SQL we give you to create a role limited to those tables, then swap in its connection
              string.
            </li>
          </ol>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="db-connection" className="text-[13px] font-medium">
              Connection string
            </label>
            <input
              id="db-connection"
              name="connection"
              type="password"
              required
              autoComplete="off"
              spellCheck={false}
              placeholder="postgresql://user:password@host:5432/postgres"
              className={cn(CONTROL, "font-mono")}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="db-schemas" className="text-[13px] font-medium">
              Schemas <span className="font-normal text-muted">(optional)</span>
            </label>
            <input
              id="db-schemas"
              name="schemas"
              defaultValue="public"
              autoComplete="off"
              spellCheck={false}
              className={cn(CONTROL, "font-mono")}
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" loading={pending} disabled={!canEdit}>
              Store and read tables
            </Button>
            {tables.length ? (
              <Button type="button" variant="ghost" onClick={() => setReplacing(false)}>
                Cancel
              </Button>
            ) : null}
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button variant="ghost" disabled={!canEdit} onClick={() => setReplacing(true)}>
            Replace connection string...
          </Button>
          <Button
            variant="ghost"
            loading={pending}
            disabled={!canEdit}
            onClick={() =>
              start(async () => {
                const res = await readDatabaseTables(org, siteId);
                if (res.ok) setTables(res.tables);
                toast.show(
                  res.ok ? { message: "Tables read again." } : { message: res.error, tone: "error" },
                );
              })
            }
          >
            Read the tables again
          </Button>
        </div>
      )}

      {tables.length ? (
        <section aria-labelledby="db-map-h" className="flex flex-col gap-3">
          <h3 id="db-map-h" className="text-[14px] font-semibold">
            Your tables
          </h3>
          <ul className="flex flex-col gap-2">
            {tables.map((t) => (
              <li
                key={t.table}
                className="flex flex-col gap-3 rounded-[10px] border border-line bg-surface p-3"
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="truncate font-mono text-[13px] font-medium">{t.table}</p>
                    <p className="text-[13px] text-muted">Why: {t.reason}</p>
                  </div>
                  <select
                    aria-label={`What ${t.table} holds`}
                    value={t.label}
                    onChange={(e) => update(t.table, { label: e.target.value as TableLabel })}
                    className={cn(CONTROL, "sm:w-[240px]")}
                  >
                    {LABELS.map((l) => (
                      <option key={l.value} value={l.value}>
                        {l.label}
                      </option>
                    ))}
                  </select>
                </div>
                {t.label === "content" ? (
                  <div className="grid gap-2 sm:grid-cols-2">
                    <ColumnPick
                      label="Key column"
                      value={t.key}
                      columns={t.columns}
                      onChange={(v) => update(t.table, { key: v })}
                    />
                    <ColumnPick
                      label="Column that makes a row public"
                      value={t.publishColumn}
                      columns={t.columns}
                      onChange={(v) => update(t.table, { publishColumn: v })}
                    />
                    <ColumnPick
                      label="Slug column"
                      optional
                      value={t.slugColumn}
                      columns={t.columns}
                      onChange={(v) => update(t.table, { slugColumn: v })}
                    />
                    <div className="flex flex-col gap-1">
                      <label htmlFor={`url-${t.table}`} className="text-[13px] text-muted">
                        Page address pattern (optional)
                      </label>
                      <input
                        id={`url-${t.table}`}
                        value={t.urlPattern}
                        onChange={(e) => update(t.table, { urlPattern: e.target.value })}
                        placeholder="https://example.com/blog/{slug}"
                        className={cn(CONTROL, "font-mono")}
                      />
                    </div>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
          <Button
            variant="secondary"
            loading={pending}
            disabled={!canEdit}
            className="self-start"
            onClick={() =>
              start(async () => {
                const res = await saveTableMap(
                  org,
                  siteId,
                  tables.map((t) => ({
                    table: t.table,
                    label: t.label,
                    key: t.key,
                    publishColumn: t.publishColumn,
                    slugColumn: t.slugColumn,
                    urlPattern: t.urlPattern,
                  })),
                );
                if (!res.ok) {
                  toast.show({ message: res.error, tone: "error" });
                  return;
                }
                setSql(res.sql);
                toast.show({ message: "Table map confirmed." });
              })
            }
          >
            Confirm this map
          </Button>
        </section>
      ) : null}

      {sql ? <ScopedSql sql={sql} /> : null}
    </div>
  );
}

function ColumnPick({
  label,
  value,
  columns,
  optional,
  onChange,
}: {
  label: string;
  value: string;
  columns: string[];
  optional?: boolean;
  onChange: (v: string) => void;
}) {
  return (
    <label className="flex flex-col gap-1 text-[13px] text-muted">
      {label}
      {optional ? " (optional)" : ""}
      <select value={value} onChange={(e) => onChange(e.target.value)} className={cn(CONTROL, "text-fg")}>
        <option value="">{optional ? "None" : "Choose a column"}</option>
        {columns.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </select>
    </label>
  );
}

function ScopedSql({ sql }: { sql: string }) {
  const toast = useToast();
  return (
    <section aria-labelledby="db-sql-h" className="flex flex-col gap-3">
      <h3 id="db-sql-h" className="text-[14px] font-semibold">
        Create the limited role
      </h3>
      <p className="text-[14px] text-muted">
        Run this in your database as an admin and choose a strong password. Then use Replace connection string
        above to give us the new role&apos;s connection string instead of the one you pasted. From then on
        agents can only read and write the content tables.
      </p>
      <pre className="max-h-[280px] overflow-auto rounded-[8px] border border-line bg-surface-2 p-3 font-mono text-[12px] leading-5 whitespace-pre-wrap">
        {sql}
      </pre>
      <Button
        variant="secondary"
        className="self-start"
        onClick={() =>
          void navigator.clipboard.writeText(sql).then(
            () => toast.show({ message: "SQL copied." }),
            () => toast.show({ message: "Copying did not work. Select the text instead.", tone: "error" }),
          )
        }
      >
        <Copy aria-hidden className="size-4" strokeWidth={1.75} />
        Copy SQL
      </Button>
    </section>
  );
}
