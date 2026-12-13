"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import type {
  KeechLessonDto,
  KeechLessonStatus,
} from "@/lib/keechLessonsShared";

type SortKey = "nick" | "steamId" | "theory" | "status";
type SortDir = "asc" | "desc";
type TabId = "active" | "done";

const PAGE_SIZE = 50;

type Props = {
  initialLessons: KeechLessonDto[];
  canEdit: boolean;
};

function statusClass(s: KeechLessonStatus): string {
  if (s === "PRESENT") return "is-present";
  if (s === "ABSENT") return "is-absent";
  return "is-pending";
}

function isDone(s: KeechLessonStatus): boolean {
  return s === "PRESENT" || s === "ABSENT";
}

export function LessonsClient({ initialLessons, canEdit }: Props) {
  const [lessons, setLessons] = useState(initialLessons);
  const [tab, setTab] = useState<TabId>("active");
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("theory");
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const [modalId, setModalId] = useState<string | null>(null);
  const [draftComment, setDraftComment] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);
  const [swapIds, setSwapIds] = useState<string[]>([]);

  useEffect(() => setMounted(true), []);

  const stats = useMemo(() => {
    let present = 0;
    let absent = 0;
    let pending = 0;
    for (const row of lessons) {
      if (row.status === "PRESENT") present += 1;
      else if (row.status === "ABSENT") absent += 1;
      else pending += 1;
    }
    const marked = present + absent;
    const pct = marked > 0 ? Math.round((1000 * present) / marked) / 10 : 0;
    return {
      total: lessons.length,
      present,
      absent,
      pending,
      marked,
      pct,
    };
  }, [lessons]);

  const modalLesson = useMemo(
    () => lessons.find((l) => l.id === modalId) || null,
    [lessons, modalId]
  );

  useEffect(() => {
    if (modalLesson) setDraftComment(modalLesson.comment || "");
  }, [modalLesson]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    let rows = lessons.filter((r) =>
      tab === "done" ? isDone(r.status) : r.status === "PENDING"
    );
    if (needle) {
      rows = rows.filter((r) => {
        const nick = r.nick.toLowerCase();
        const sid = (r.steamId || "").toLowerCase();
        return nick.includes(needle) || sid.includes(needle);
      });
    }
    const dir = sortDir === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => {
      if (sortKey === "nick") {
        return a.nick.localeCompare(b.nick, "ru") * dir;
      }
      if (sortKey === "steamId") {
        return (a.steamId || "").localeCompare(b.steamId || "") * dir;
      }
      if (sortKey === "status") {
        return a.statusLabel.localeCompare(b.statusLabel, "ru") * dir;
      }
      const ay = `${a.theoryYmd}T${String(a.theoryHour).padStart(2, "0")}`;
      const by = `${b.theoryYmd}T${String(b.theoryHour).padStart(2, "0")}`;
      return ay.localeCompare(by) * dir;
    });
  }, [lessons, q, sortKey, sortDir, tab]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount);

  useEffect(() => {
    if (page !== safePage) setPage(safePage);
  }, [page, safePage]);

  const pageRows = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filtered.slice(start, start + PAGE_SIZE);
  }, [filtered, safePage]);

  const swapPair = useMemo(() => {
    if (swapIds.length !== 2) return null;
    const a = lessons.find((l) => l.id === swapIds[0]);
    const b = lessons.find((l) => l.id === swapIds[1]);
    if (!a || !b) return null;
    return { a, b };
  }, [lessons, swapIds]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
    setPage(1);
  };

  const switchTab = (next: TabId) => {
    setTab(next);
    setPage(1);
    setSwapIds([]);
  };

  const toggleSwapPick = (id: string) => {
    setSwapIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 2) return [prev[1], id];
      return [...prev, id];
    });
  };

  const patchLesson = useCallback(
    async (id: string, body: Record<string, unknown>) => {
      setSaving(true);
      setErr(null);
      try {
        const res = await fetch(`/api/lessons/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        if (!res.ok) {
          const j = (await res.json().catch(() => null)) as {
            error?: string;
          } | null;
          throw new Error(j?.error || `save ${res.status}`);
        }
        const data = (await res.json()) as { lesson: KeechLessonDto };
        setLessons((prev) =>
          prev.map((l) => (l.id === id ? data.lesson : l))
        );
        return data.lesson;
      } catch (e) {
        setErr(e instanceof Error ? e.message : "ошибка сохранения");
        return null;
      } finally {
        setSaving(false);
      }
    },
    []
  );

  const setStatus = async (id: string, status: KeechLessonStatus) => {
    await patchLesson(id, { status });
  };

  const saveComment = async () => {
    if (!modalId || !canEdit) return;
    const updated = await patchLesson(modalId, { comment: draftComment });
    if (updated) setModalId(null);
  };

  const doSwap = async () => {
    if (!canEdit || swapIds.length !== 2) return;
    setSaving(true);
    setErr(null);
    try {
      const res = await fetch("/api/lessons", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "swap",
          idA: swapIds[0],
          idB: swapIds[1],
        }),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(j?.error || `swap ${res.status}`);
      }
      const data = (await res.json()) as { lessons: KeechLessonDto[] };
      const byId = new Map(data.lessons.map((l) => [l.id, l]));
      setLessons((prev) => prev.map((l) => byId.get(l.id) || l));
      setSwapIds([]);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "ошибка обмена");
    } finally {
      setSaving(false);
    }
  };

  const openComment = (row: KeechLessonDto) => {
    setDraftComment(row.comment || "");
    setModalId(row.id);
  };

  const sortMark = (key: SortKey) =>
    sortKey === key ? (sortDir === "asc" ? " ↑" : " ↓") : "";

  const colSpan = canEdit ? 6 : 4;
  const rangeFrom =
    filtered.length === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1;
  const rangeTo = Math.min(safePage * PAGE_SIZE, filtered.length);

  return (
    <div className="lessons-page">
      <header className="lessons-head">
        <div>
          <p className="lessons-kicker">BlackBerry · теория</p>
          <h1>График занятий с Кичом</h1>
          <p className="lessons-sub">
            Ник, дата теории, явка и комментарии. Фильтр по нику или Steam ID.
            {canEdit
              ? " Отметь двух человек галочками и нажми «Поменять местами» — они обменяются датой теории. После «был» / «не был» строка уходит во вкладку «Завершённые»."
              : ""}
          </p>
        </div>
        <div className="lessons-tools">
          <label className="lessons-filter">
            <span>Поиск</span>
            <input
              type="search"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
              placeholder="ник или Steam ID"
              autoComplete="off"
            />
          </label>
          <p className="lessons-count">
            {filtered.length === 0
              ? `0 из ${tab === "done" ? stats.marked : stats.pending}`
              : `${rangeFrom}–${rangeTo} · ${filtered.length} в списке`}
          </p>
        </div>
      </header>

      <section className="lessons-stats" aria-label="Статистика явки">
        <div className="lessons-stat">
          <span className="lessons-stat-label">Всего</span>
          <strong className="lessons-stat-value">{stats.total}</strong>
        </div>
        <div className="lessons-stat">
          <span className="lessons-stat-label">Ожидают</span>
          <strong className="lessons-stat-value is-pending">
            {stats.pending}
          </strong>
        </div>
        <div className="lessons-stat">
          <span className="lessons-stat-label">Был</span>
          <strong className="lessons-stat-value is-present">
            {stats.present}
          </strong>
        </div>
        <div className="lessons-stat">
          <span className="lessons-stat-label">Не был</span>
          <strong className="lessons-stat-value is-absent">
            {stats.absent}
          </strong>
        </div>
        <div className="lessons-stat lessons-stat-pct">
          <span className="lessons-stat-label">Явка</span>
          <strong className="lessons-stat-value">
            {stats.marked > 0 ? `${stats.pct}%` : "—"}
          </strong>
          <span className="lessons-stat-hint">
            {stats.marked > 0
              ? `${stats.present} из ${stats.marked} отмеченных`
              : "ещё нет отметок"}
          </span>
        </div>
      </section>

      <div className="lessons-tabs" role="tablist" aria-label="Списки занятий">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "active"}
          className={`lessons-tab${tab === "active" ? " is-on" : ""}`}
          onClick={() => switchTab("active")}
        >
          График
          <span className="lessons-tab-n">{stats.pending}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "done"}
          className={`lessons-tab${tab === "done" ? " is-on" : ""}`}
          onClick={() => switchTab("done")}
        >
          Завершённые
          <span className="lessons-tab-n">{stats.marked}</span>
        </button>
      </div>

      {canEdit && tab === "active" && swapPair ? (
        <div className="lessons-swap-bar">
          <p>
            Обмен: <strong>{swapPair.a.nick}</strong>{" "}
            <span className="lessons-swap-meta">({swapPair.a.theoryLabel})</span>
            {" ↔ "}
            <strong>{swapPair.b.nick}</strong>{" "}
            <span className="lessons-swap-meta">({swapPair.b.theoryLabel})</span>
          </p>
          <div className="lessons-swap-actions">
            <button
              type="button"
              className="lessons-btn-ghost"
              disabled={saving}
              onClick={() => setSwapIds([])}
            >
              Сбросить
            </button>
            <button
              type="button"
              className="lessons-btn-save"
              disabled={saving}
              onClick={() => void doSwap()}
            >
              {saving ? "Меняю…" : "Поменять местами"}
            </button>
          </div>
        </div>
      ) : canEdit && tab === "active" && swapIds.length === 1 ? (
        <p className="lessons-swap-hint">
          Выбран{" "}
          <strong>
            {lessons.find((l) => l.id === swapIds[0])?.nick || "…"}
          </strong>
          — отметь второго для обмена слотами.
        </p>
      ) : null}

      {err ? <p className="lessons-err">{err}</p> : null}

      <div className="lessons-table-wrap">
        <table className="lessons-table">
          <thead>
            <tr>
              {canEdit && tab === "active" ? (
                <th className="lessons-pick-col">обмен</th>
              ) : null}
              <th>
                <button type="button" onClick={() => toggleSort("nick")}>
                  Ник{sortMark("nick")}
                </button>
              </th>
              <th>
                <button type="button" onClick={() => toggleSort("theory")}>
                  Дата теории{sortMark("theory")}
                </button>
              </th>
              <th>
                <button type="button" onClick={() => toggleSort("status")}>
                  Статус{sortMark("status")}
                </button>
              </th>
              <th>Комментарии</th>
              {canEdit ? (
                <th>
                  <button type="button" onClick={() => toggleSort("steamId")}>
                    Steam ID{sortMark("steamId")}
                  </button>
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {pageRows.length === 0 ? (
              <tr>
                <td
                  colSpan={
                    canEdit && tab === "active"
                      ? colSpan
                      : canEdit
                        ? colSpan - 1
                        : 4
                  }
                  className="lessons-empty"
                >
                  {tab === "done"
                    ? "Пока нет завершённых — отметь «был» или «не был» в графике."
                    : "Ничего не найдено"}
                </td>
              </tr>
            ) : (
              pageRows.map((row) => {
                const picked = swapIds.includes(row.id);
                return (
                  <tr
                    key={row.id}
                    className={picked ? "is-swap-picked" : undefined}
                  >
                    {canEdit && tab === "active" ? (
                      <td className="lessons-pick-col">
                        <label className="lessons-pick">
                          <input
                            type="checkbox"
                            checked={picked}
                            disabled={saving}
                            onChange={() => toggleSwapPick(row.id)}
                            aria-label={`Выбрать ${row.nick} для обмена`}
                          />
                        </label>
                      </td>
                    ) : null}
                    <td>
                      <span className="lessons-nick">{row.nick}</span>
                      {row.faction ? (
                        <span className="lessons-faction">{row.faction}</span>
                      ) : null}
                    </td>
                    <td>
                      <span className="lessons-date">{row.theoryLabel}</span>
                    </td>
                    <td>
                      {canEdit ? (
                        <div className="lessons-status-edit">
                          <button
                            type="button"
                            className={`lessons-status-btn${
                              row.status === "PRESENT" ? " is-on" : ""
                            }`}
                            disabled={saving}
                            onClick={() => void setStatus(row.id, "PRESENT")}
                          >
                            был
                          </button>
                          <button
                            type="button"
                            className={`lessons-status-btn is-absent-btn${
                              row.status === "ABSENT" ? " is-on" : ""
                            }`}
                            disabled={saving}
                            onClick={() => void setStatus(row.id, "ABSENT")}
                          >
                            не был
                          </button>
                          {tab === "done" ? (
                            <button
                              type="button"
                              className="lessons-status-btn is-reset-btn"
                              disabled={saving}
                              onClick={() => void setStatus(row.id, "PENDING")}
                              title="Вернуть в график"
                            >
                              вернуть
                            </button>
                          ) : row.status === "PENDING" ? (
                            <span className="lessons-status is-pending">
                              ожидает
                            </span>
                          ) : null}
                        </div>
                      ) : (
                        <span
                          className={`lessons-status ${statusClass(row.status)}`}
                        >
                          {row.statusLabel}
                        </span>
                      )}
                    </td>
                    <td>
                      <button
                        type="button"
                        className={`lessons-comment-btn${
                          row.comment ? " has-text" : ""
                        }`}
                        onClick={() => openComment(row)}
                      >
                        {row.comment
                          ? row.comment.length > 42
                            ? `${row.comment.slice(0, 42)}…`
                            : row.comment
                          : canEdit
                            ? "написать"
                            : "открыть"}
                      </button>
                    </td>
                    {canEdit ? (
                      <td className="lessons-sid">{row.steamId || "—"}</td>
                    ) : null}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {filtered.length > PAGE_SIZE ? (
        <nav className="lessons-pager" aria-label="Страницы списка">
          <button
            type="button"
            className="lessons-pager-btn"
            disabled={safePage <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            ← Назад
          </button>
          <p className="lessons-pager-meta">
            стр. {safePage} из {pageCount}
            <span className="lessons-pager-hint">по {PAGE_SIZE}</span>
          </p>
          <button
            type="button"
            className="lessons-pager-btn"
            disabled={safePage >= pageCount}
            onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
          >
            Вперёд →
          </button>
        </nav>
      ) : null}

      {mounted && modalLesson
        ? createPortal(
            <div
              className="lessons-modal-backdrop"
              role="presentation"
              onClick={() => setModalId(null)}
            >
              <div
                className="lessons-modal"
                role="dialog"
                aria-modal="true"
                aria-labelledby="lessons-modal-title"
                onClick={(e) => e.stopPropagation()}
              >
                <header className="lessons-modal-head">
                  <div>
                    <p className="lessons-kicker">комментарий</p>
                    <h2 id="lessons-modal-title">{modalLesson.nick}</h2>
                    <p className="lessons-modal-meta">
                      {modalLesson.theoryLabel} · {modalLesson.statusLabel}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="lessons-modal-close"
                    onClick={() => setModalId(null)}
                    aria-label="Закрыть"
                  >
                    ×
                  </button>
                </header>
                {canEdit ? (
                  <>
                    <textarea
                      className="lessons-modal-textarea"
                      value={draftComment}
                      onChange={(e) => setDraftComment(e.target.value)}
                      rows={8}
                      placeholder="Комментарий к занятию…"
                    />
                    <div className="lessons-modal-actions">
                      <button
                        type="button"
                        className="lessons-btn-ghost"
                        onClick={() => setModalId(null)}
                      >
                        Отмена
                      </button>
                      <button
                        type="button"
                        className="lessons-btn-save"
                        disabled={saving}
                        onClick={() => void saveComment()}
                      >
                        {saving ? "Сохраняю…" : "Сохранить"}
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="lessons-modal-body">
                    {modalLesson.comment ? (
                      <p>{modalLesson.comment}</p>
                    ) : (
                      <p className="muted">Комментариев пока нет.</p>
                    )}
                  </div>
                )}
              </div>
            </div>,
            document.body
          )
        : null}
    </div>
  );
}
