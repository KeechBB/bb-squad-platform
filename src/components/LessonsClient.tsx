"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import type {
  KeechLessonDto,
  KeechLessonStatus,
} from "@/lib/keechLessonsShared";

type SortKey = "nick" | "steamId" | "theory" | "status";
type SortDir = "asc" | "desc";

type Props = {
  initialLessons: KeechLessonDto[];
  canEdit: boolean;
};

function statusClass(s: KeechLessonStatus): string {
  if (s === "PRESENT") return "is-present";
  if (s === "ABSENT") return "is-absent";
  return "is-pending";
}

export function LessonsClient({ initialLessons, canEdit }: Props) {
  const [lessons, setLessons] = useState(initialLessons);
  const [q, setQ] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("theory");
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const [modalId, setModalId] = useState<string | null>(null);
  const [draftComment, setDraftComment] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => setMounted(true), []);

  const modalLesson = useMemo(
    () => lessons.find((l) => l.id === modalId) || null,
    [lessons, modalId]
  );

  useEffect(() => {
    if (modalLesson) setDraftComment(modalLesson.comment || "");
  }, [modalLesson]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    let rows = lessons;
    if (needle) {
      rows = rows.filter((r) => {
        const nick = r.nick.toLowerCase();
        const sid = (r.steamId || "").toLowerCase();
        return nick.includes(needle) || sid.includes(needle);
      });
    }
    const dir = sortDir === "asc" ? 1 : -1;
    const sorted = [...rows].sort((a, b) => {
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
    return sorted;
  }, [lessons, q, sortKey, sortDir]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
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
          const j = (await res.json().catch(() => null)) as { error?: string } | null;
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

  const openComment = (row: KeechLessonDto) => {
    setDraftComment(row.comment || "");
    setModalId(row.id);
  };

  const sortMark = (key: SortKey) =>
    sortKey === key ? (sortDir === "asc" ? " ↑" : " ↓") : "";

  return (
    <div className="lessons-page">
      <header className="lessons-head">
        <div>
          <p className="lessons-kicker">BlackBerry · теория</p>
          <h1>График занятий с Кичом</h1>
          <p className="lessons-sub">
            Ник, дата теории, явка и комментарии. Фильтр по нику или Steam ID.
          </p>
        </div>
        <div className="lessons-tools">
          <label className="lessons-filter">
            <span>Поиск</span>
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="ник или Steam ID"
              autoComplete="off"
            />
          </label>
          <p className="lessons-count">
            {filtered.length} из {lessons.length}
          </p>
        </div>
      </header>

      {err ? <p className="lessons-err">{err}</p> : null}

      <div className="lessons-table-wrap">
        <table className="lessons-table">
          <thead>
            <tr>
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
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={canEdit ? 5 : 4} className="lessons-empty">
                  Ничего не найдено
                </td>
              </tr>
            ) : (
              filtered.map((row) => (
                <tr key={row.id}>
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
                        {row.status === "PENDING" ? (
                          <span className="lessons-status is-pending">ожидает</span>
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
              ))
            )}
          </tbody>
        </table>
      </div>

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
