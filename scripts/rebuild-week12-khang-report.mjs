import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";

const root = resolve(new URL("..", import.meta.url).pathname);
const source = "/Users/khangnguyen/Downloads/Tuan12_BaoCaoTienDo_BadmintonShopRAG.docx";
const output = resolve(root, "Tuan12_BaoCaoTienDo_BadmintonShopRAG_lam_lai.docx");
const workDir = mkdtempSync(resolve(tmpdir(), "week12-khang-report-"));

function replaceOnce(content, expected, replacement) {
  const count = content.split(expected).length - 1;
  if (count !== 1) throw new Error(`Expected exactly one occurrence for: ${expected.slice(0, 72)}`);
  return content.replace(expected, replacement);
}

function replaceParagraphCheckbox(content, paragraphId) {
  const pattern = new RegExp(`(<w:p[^>]*w14:paraId="${paragraphId}"[\\s\\S]*?</w:p>)`);
  const match = content.match(pattern);
  if (!match) throw new Error(`Could not find paragraph ${paragraphId}`);
  const updated = match[1].replace("☐", "☒");
  if (updated === match[1]) throw new Error(`Could not mark paragraph ${paragraphId}`);
  return content.replace(match[1], updated);
}

try {
  execFileSync("unzip", ["-qq", source, "-d", workDir]);
  const documentPath = resolve(workDir, "word/document.xml");
  let documentXml = readFileSync(documentPath, "utf8");

  documentXml = replaceOnce(
    documentXml,
    "- Thống nhất response answer/citedProducts và giao diện khi API chậm, lỗi hoặc thiếu dữ liệu.",
    "- Tạo client chat API + service catalog; xử lý loading, chậm, hủy, retry, lỗi và thiếu dữ liệu.",
  );
  documentXml = replaceOnce(
    documentXml,
    "- Cấu trúc response chuẩn answer/cited Products, UI loading/error.",
    "- answer/citedProducts; thẻ nguồn path server; server/UI 10/10, API Mongo trả 200 và 2 link đạt.",
  );
  documentXml = replaceParagraphCheckbox(documentXml, "0000002C");
  documentXml = replaceOnce(
    documentXml,
    "Tỷ lệ hoàn thành so với kế hoạch tuần: …… %",
    "Tỷ lệ hoàn thành phần Nguyễn Phát Khang đã xác minh: 100%",
  );
  documentXml = replaceOnce(documentXml, "Đánh giá chung: ", "Đánh giá phần Khang: ");
  documentXml = replaceParagraphCheckbox(documentXml, "0000003A");
  documentXml = replaceOnce(
    documentXml,
    "− Source code &amp; module: server/src/modules/rag/rag.routes.ts, server/src/modules/catalog/catalog.service.ts, server/src/config/env.ts.",
    "− Source code: client/src/api/rag/chat.api.ts; AdvisorChatPanel.tsx; server/src/modules/rag/catalog-chat.service.ts.",
  );
  documentXml = replaceOnce(
    documentXml,
    "− Tài liệu/Bằng chứng: API chat thật, sequence diagram, system prompt và tập test nguồn/ngoài phạm vi, Commit/PR, ảnh/video/log kiểm thử.",
    "− Kiểm tra: test:week-12 server 10/10; API Mongo 200, 2/2 link sản phẩm 200; client build đạt.",
  );
  documentXml = replaceOnce(
    documentXml,
    "− Vướng mắc thực tế &amp; cách xử lý: ……………………………………………………………………………………………………………………………………………………………………………………",
    "− Vướng mắc thực tế &amp; cách xử lý: Đã gắn service catalog; API Mongo trả 200. LLM/vector search là phần mở rộng sau.",
  );
  documentXml = replaceOnce(
    documentXml,
    "……………………………………………………………………………………………………………………………………………………………………………………",
    "Đề nghị kiểm thử click thẻ nguồn trên trình duyệt và giữ kiểm tra SKU/giá/tồn khi ghép LLM/vector search.",
  );
  documentXml = replaceOnce(
    documentXml,
    "− Nguyễn Phát Khang: Thay createAdvisorReply bằng chat API; loading, retry, hủy yêu cầu; thẻ nguồn, so sánh 2–3 sản phẩm và đi đến chi tiết chọn SKU.",
    "− Nguyễn Phát Khang: Kiểm thử E2E chat với MongoDB; đối chiếu 2–3 nguồn, SKU/giá/tồn và link chi tiết.",
  );

  writeFileSync(documentPath, documentXml);
  rmSync(output, { force: true });
  execFileSync("zip", ["-X", "-q", "-r", output, "."], { cwd: workDir });
  console.log(output);
} finally {
  rmSync(workDir, { recursive: true, force: true });
}
