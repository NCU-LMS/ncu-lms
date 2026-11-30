import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";

// 需要全域掛載 DOMMatrix 供 pdfjs 於 Node 環境使用
import { DOMMatrix } from "canvas";
globalThis.DOMMatrix = DOMMatrix;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "../../");

export const PdfHelper = {
  resolveFilePath(filePath) {
    if (!filePath) return null;

    const cleanPath = filePath.replace(/^[/\\]+/, "");
    // 資料庫存的是 "/uploads/xxx"；Windows 上 path.isAbsolute 會把它當成 C:\uploads，需先排除
    if (/^uploads[/\\]/.test(cleanPath)) {
      return path.join(projectRoot, cleanPath);
    }

    if (path.isAbsolute(filePath)) {
      return filePath;
    }

    return path.join(projectRoot, cleanPath);
  },

  isPathInsideUploads(filePath) {
    const resolved = this.resolveFilePath(filePath);
    if (!resolved) return false;
    const uploadsDir = path.resolve(projectRoot, "uploads");
    const relative = path.relative(uploadsDir, path.resolve(resolved));
    return Boolean(relative) && !relative.startsWith("..") && !path.isAbsolute(relative);
  },

  async extractTextPages(filePath, { startPage = 1, maxPages = 8, maxChars = 12000 } = {}) {
    if (!filePath || !this.isPathInsideUploads(filePath)) {
      return {
        text: "",
        totalPages: 0,
        startPage: 0,
        endPage: 0,
        truncated: false,
        exists: false,
      };
    }

    try {
      const fullPath = this.resolveFilePath(filePath);
      if (!fs.existsSync(fullPath)) {
        return {
          text: "",
          totalPages: 0,
          startPage: 0,
          endPage: 0,
          truncated: false,
          exists: false,
        };
      }

      const dataBuffer = new Uint8Array(fs.readFileSync(fullPath));
      const loadingTask = pdfjsLib.getDocument({ data: dataBuffer });
      const pdfDocument = await loadingTask.promise;
      const totalPages = pdfDocument.numPages;

      if (totalPages === 0) {
        return {
          text: "",
          totalPages: 0,
          startPage: 0,
          endPage: 0,
          truncated: false,
          exists: true,
        };
      }

      const safeStart = Math.min(Math.max(Math.trunc(Number(startPage)) || 1, 1), totalPages);
      const safePageCount = Math.min(Math.max(Math.trunc(Number(maxPages)) || 8, 1), 20);
      const safeMaxChars = Math.min(Math.max(Math.trunc(Number(maxChars)) || 12000, 500), 30000);
      const endPage = Math.min(safeStart + safePageCount - 1, totalPages);

      let text = "";
      let truncatedByChars = false;

      for (let pageNum = safeStart; pageNum <= endPage; pageNum++) {
        const page = await pdfDocument.getPage(pageNum);
        const textContent = await page.getTextContent();
        const pageText = textContent.items.map((item) => item.str).join(" ").trim();
        const block = `[第 ${pageNum} 頁]\n${pageText}\n\n`;
        if (text.length + block.length > safeMaxChars) {
          text += block.slice(0, Math.max(0, safeMaxChars - text.length));
          truncatedByChars = true;
          break;
        }
        text += block;
      }

      return {
        text: text.trim(),
        totalPages,
        startPage: safeStart,
        endPage,
        truncated: truncatedByChars || endPage < totalPages,
        exists: true,
      };
    } catch (err) {
      console.error("[pdfHelper] 分頁解析 PDF 發生錯誤：", err);
      console.error("失敗的檔案路徑是：", filePath);
      return {
        text: "",
        totalPages: 0,
        startPage: 0,
        endPage: 0,
        truncated: false,
        exists: true,
        error: "PDF 無法解析",
      };
    }
  },

    async extractText(filePath, maxPages = 20) {
    if (!filePath) return "";

    let pdfText = "";
    try {
      const fullPath = this.resolveFilePath(filePath);

      if (fs.existsSync(fullPath)) {

        const dataBuffer = new Uint8Array(fs.readFileSync(fullPath));
        const loadingTask = pdfjsLib.getDocument({ data: dataBuffer });
        const pdfDocument = await loadingTask.promise;
        const pagesToRead = Math.min(pdfDocument.numPages, maxPages);

        for (let pageNum = 1; pageNum <= pagesToRead; pageNum++) {
          const page = await pdfDocument.getPage(pageNum);
          const textContent = await page.getTextContent();
          const pageText = textContent.items.map(item => item.str).join(" ");
          pdfText += pageText + "\n";
        }

        return pdfText.substring(0, 50000);
      } else {
      }
    } catch (err) {

      console.error("[pdfHelper] 底層解析 PDF 發生錯誤：", err);
      console.error("失敗的檔案路徑是：", filePath);

      return "";}
    return pdfText;
  }
};
