import { History, Trash2, Eye, AlertTriangle, CheckCircle2 } from "lucide-react";
import type { PrintRunRecord } from "@/shared/types";

export function PrintRecords({
  records,
  activeId,
  onReview,
  onDelete,
}: {
  records: PrintRunRecord[];
  activeId: string | null;
  onReview: (record: PrintRunRecord) => void;
  onDelete: (id: string) => void;
}) {
  return (
    <section className="print-records">
      <div className="subheading">
        <h3>
          <History size={15} /> 打印记录 · 保存后可逐段回看停喷与移位
        </h3>
        <span>{records.length} / 6 条</span>
      </div>
      {records.length === 0 ? (
        <div className="records-empty">
          <History size={26} strokeWidth={1.3} />
          <p>
            调整参数并生成路线后，点击「保存打印记录」。成功件可送入施釉烧成；
            失败路线会保留实际变形坯体，随时打开逐段检查。
          </p>
        </div>
      ) : (
        <div className="record-grid">
          {records.map((record) => {
            const run = record.run;
            const active = record.id === activeId;
            return (
              <article
                key={record.id}
                className={`record-card ${run.status} ${active ? "active" : ""}`}
              >
                <header>
                  <span className={`status-badge ${run.status}`}>
                    {run.status === "success" ? (
                      <>
                        <CheckCircle2 size={12} /> 路线成功
                      </>
                    ) : (
                      <>
                        <AlertTriangle size={12} /> 失败坯体已保留
                      </>
                    )}
                  </span>
                  <time>
                    {new Date(record.createdAt).toLocaleString("zh-CN", {
                      month: "2-digit",
                      day: "2-digit",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </time>
                </header>
                <h4>{record.name}</h4>
                <div className="record-metrics">
                  <span>
                    {run.metrics.layerCount} 层 · {run.segments.length} 段
                  </span>
                  <span>
                    最薄 {run.metrics.minThicknessMm.toFixed(1)} mm
                  </span>
                  <span>下垂 {run.metrics.sagMm.toFixed(1)} mm</span>
                  <span>瘤 {run.metrics.lumpMm.toFixed(1)} mm</span>
                </div>
                {run.status === "failed" && (
                  <p className="record-fail-reason">
                    {run.failureReasons[0]?.split("：")[0] ?? "未通过可打印性核对"}
                  </p>
                )}
                <footer>
                  <button
                    className="text-button"
                    onClick={() => onReview(record)}
                  >
                    <Eye size={14} />
                    {active ? "正在回看" : "逐段回看"}
                  </button>
                  <button
                    className="icon"
                    aria-label={`删除打印记录${record.name}`}
                    onClick={() => onDelete(record.id)}
                  >
                    <Trash2 size={15} />
                  </button>
                </footer>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
