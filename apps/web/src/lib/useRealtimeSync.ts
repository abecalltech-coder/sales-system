import { useEffect } from "react";
import { io, Socket } from "socket.io-client";
import { useQueryClient } from "@tanstack/react-query";
import { refreshAccessToken } from "./api";

let socket: Socket | null = null;

/** アプリ全体で単一のSocket.IO接続を共有する(プレゼンス/カーソル共有など複数フックから利用) */
export function getSocket(): Socket {
  if (!socket) {
    const s = io("/", { withCredentials: true, path: "/socket.io" });
    socket = s;
    /**
     * サーバーの再起動・端末のスリープ等で切れたあと、再接続時のログイン情報(access_token)が
     * 期限切れだとサーバーが接続を切り、Socket.IO はそれ以上自動で繋ぎ直さない。
     * その結果「ログイン中」が誰もいない表示になっていた(要望)。ログインを更新してから繋ぎ直す。
     */
    let retrying = false;
    let failures = 0;
    const reconnectWithFreshLogin = async () => {
      if (retrying || s.connected) return;
      retrying = true;
      const ok = await refreshAccessToken();
      retrying = false;
      if (!ok) return; // ログアウト済みなら繋がない(ログイン後の画面遷移で再度呼ばれる)
      failures += 1;
      window.setTimeout(
        () => !s.connected && s.connect(),
        Math.min(30_000, 1000 * failures),
      );
    };
    s.on("connect", () => {
      failures = 0;
    });
    s.on("disconnect", (reason) => {
      // サーバー側から切られた(=認証が通らなかった)ときは自動再接続されないので自分で繋ぎ直す
      if (reason === "io server disconnect") void reconnectWithFreshLogin();
    });
    s.on("connect_error", () => void reconnectWithFreshLogin());
    /**
     * スリープ明け等で、接続済みに見えて実は切れている(応答が返らない)ことがあり、
     * その間「ログイン中」や「このタブを開いている人」が古いままになっていた(要望)。
     * 画面に戻ったときと1分ごとに応答を確かめ、返らなければ繋ぎ直す。
     */
    const checkAlive = () => {
      if (!s.connected) {
        void reconnectWithFreshLogin();
        return;
      }
      s.timeout(5000).emit("online.request", (err: unknown) => {
        if (err && s.connected) {
          s.disconnect();
          s.connect();
        }
      });
    };
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") checkAlive();
    });
    window.setInterval(() => {
      if (document.visibilityState === "visible") checkAlive();
    }, 60_000);
  }
  return socket;
}

const ENTITY_QUERY_KEY: Record<string, string> = {
  TOSS_CASE: "toss-cases",
  APPOINTMENT: "appointments",
  VISIT: "visits",
  CONTRACT: "contracts",
  CUSTOMER: "customers",
};

interface CaseUpdatedEvent {
  entityType: keyof typeof ENTITY_QUERY_KEY;
  id: string;
}

/**
 * Socket.IOへ接続し、他ユーザーの更新をリアルタイムに画面へ反映する(セクション32)。
 * 接続にはHttpOnly Cookie(access_token)を使うため、追加の認証情報は不要。
 * 切断時もREST操作は継続でき、再接続時に自動で再購読される。
 */
export function useRealtimeSync() {
  const queryClient = useQueryClient();

  useEffect(() => {
    const s = getSocket();

    // 一覧は全件を取得するため、更新イベントごとに即再取得すると連続編集・一括投入時に重くなる。
    // 短時間のイベントはまとめて、種類ごとに1回だけ再取得する(要望: 全件表示でも重くならないように)
    const pending = new Set<string>();
    let timer: number | undefined;
    const flush = () => {
      timer = undefined;
      for (const key of pending)
        queryClient.invalidateQueries({ queryKey: [key] });
      // トス・アポが変わればサマリーの集計も変わる
      if (pending.size)
        queryClient.invalidateQueries({ queryKey: ["department-summary"] });
      pending.clear();
    };
    const handleCaseUpdated = (event: CaseUpdatedEvent) => {
      const key = ENTITY_QUERY_KEY[event.entityType];
      if (!key) return;
      pending.add(key);
      if (timer === undefined) timer = window.setTimeout(flush, 800);
    };

    s.on("case.updated", handleCaseUpdated);
    // 案件管理: 誰かが更新したら一覧を取り直す(同時編集で古い内容のまま操作しないように)
    const handleDeals = () => {
      pending.add("deals");
      if (timer === undefined) timer = window.setTimeout(flush, 800);
    };
    s.on("deals.updated", handleDeals);
    // チャット: 中身は送られてこないので、該当ルームの一覧・発言・未読数を取り直す
    const handleChat = (e: { roomId?: string }) => {
      queryClient.invalidateQueries({ queryKey: ["chat", "rooms"] });
      queryClient.invalidateQueries({ queryKey: ["chat", "unread"] });
      if (e?.roomId) {
        queryClient.invalidateQueries({
          queryKey: ["chat", "messages", e.roomId],
        });
        queryClient.invalidateQueries({ queryKey: ["chat", "room", e.roomId] });
      }
    };
    // アカウント写真の変更
    const handleUsers = () => {
      queryClient.invalidateQueries({ queryKey: ["user-options"] });
      queryClient.invalidateQueries({ queryKey: ["chat"] });
    };
    // 申込情報/明細(全員で共有)
    const handleSheets = (e: { id?: string }) => {
      queryClient.invalidateQueries({ queryKey: ["application-sheets"] });
      if (e?.id)
        queryClient.invalidateQueries({
          queryKey: ["application-sheet-photos", e.id],
        });
    };
    s.on("application-sheets.updated", handleSheets);
    const handleSummary = () =>
      queryClient.invalidateQueries({ queryKey: ["department-summary"] });
    s.on("department-summary.updated", handleSummary);
    const handleTasks = () =>
      queryClient.invalidateQueries({ queryKey: ["tasks"] });
    s.on("tasks.updated", handleTasks);
    // 要望: PCで完了したタスクがスマホでは未完了のまま。スリープ中・圏外の間に届かなかった更新を取りこぼさないよう、
    // つながり直したとき・画面に戻ったとき・通信が戻ったときに、タスクは必ず取り直す
    const refreshTasks = () => queryClient.invalidateQueries({ queryKey: ["tasks"] });
    const onVisible = () => {
      if (document.visibilityState === "visible") refreshTasks();
    };
    s.on("connect", refreshTasks);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", refreshTasks);
    window.addEventListener("pageshow", refreshTasks);
    // 稼働ルール(全員で閲覧)
    const handleWorkRules = () =>
      queryClient.invalidateQueries({ queryKey: ["work-rules"] });
    s.on("work-rules.updated", handleWorkRules);
    // 座席表(全員で共有)
    const handleSeatChart = () =>
      queryClient.invalidateQueries({ queryKey: ["seat-chart"] });
    s.on("seat-chart.updated", handleSeatChart);
    const handleMatching = () => queryClient.invalidateQueries({ queryKey: ["matching"] });
    s.on("matching.updated", handleMatching);
    // クローズ報告の項目設定(マスタ管理)
    const handleCloseConfig = () =>
      queryClient.invalidateQueries({ queryKey: ["close-report-config"] });
    s.on("close-report-config.updated", handleCloseConfig);
    // CB管理(全員で共有)
    const handleCbCases = () =>
      queryClient.invalidateQueries({ queryKey: ["cb-cases"] });
    s.on("cb-cases.updated", handleCbCases);
    // HP制作情報(一覧だけ。開いている案件は入力中の内容を上書きしないよう再取得しない)
    const handleHpProjects = () =>
      queryClient.invalidateQueries({ queryKey: ["hp-projects"] });
    s.on("hp-projects.updated", handleHpProjects);
    // トークスクリプト(全員で共有)
    const handleTalkScripts = () =>
      queryClient.invalidateQueries({ queryKey: ["talk-scripts"] });
    s.on("talk-scripts.updated", handleTalkScripts);
    // 個人別数値(責任者と本人が同じシートを見ることがある)
    const handlePersonalStats = () =>
      queryClient.invalidateQueries({ queryKey: ["personal-stats"] });
    s.on("personal-stats.updated", handlePersonalStats);
    s.on("chat.updated", handleChat);
    s.on("users.updated", handleUsers);
    return () => {
      s.off("case.updated", handleCaseUpdated);
      s.off("deals.updated", handleDeals);
      s.off("chat.updated", handleChat);
      s.off("application-sheets.updated", handleSheets);
      s.off("department-summary.updated", handleSummary);
      s.off("tasks.updated", handleTasks);
      s.off("connect", refreshTasks);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", refreshTasks);
      window.removeEventListener("pageshow", refreshTasks);
      s.off("work-rules.updated", handleWorkRules);
      s.off("seat-chart.updated", handleSeatChart);
      s.off("matching.updated", handleMatching);
      s.off("close-report-config.updated", handleCloseConfig);
      s.off("cb-cases.updated", handleCbCases);
      s.off("hp-projects.updated", handleHpProjects);
      s.off("talk-scripts.updated", handleTalkScripts);
      s.off("personal-stats.updated", handlePersonalStats);
      s.off("users.updated", handleUsers);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [queryClient]);
}
