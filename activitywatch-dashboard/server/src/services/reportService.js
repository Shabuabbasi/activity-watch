import { json2csv } from "json-2-csv";
import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import { User } from "../models/User.js";
import {
  buildMatch,
  getActiveIdleSeconds,
  getTopApps,
  getTopWebsites,
  getProductivity,
} from "./activityService.js";
import { formatDuration } from "../utils/time.js";

// Build a structured report for one employee or the whole company.
export async function buildReport({ scope, userId, from, to }) {
  if (scope === "employee") {
    return buildEmployeeReport({ userId, from, to });
  }

  // Company-wide: one row per employee plus company totals.
  const employees = await User.find({ role: "employee" }).lean();
  const rows = await Promise.all(
    employees.map(async (emp) => {
      const match = buildMatch({ userId: emp._id, from, to });
      const [activeIdle, productivity] = await Promise.all([
        getActiveIdleSeconds(match),
        getProductivity(match),
      ]);
      return {
        employee: emp.name,
        email: emp.email,
        workingTime: formatDuration(activeIdle.workingSeconds),
        activeTime: formatDuration(activeIdle.activeSeconds),
        idleTime: formatDuration(activeIdle.idleSeconds),
        productivityScore: productivity.score,
        workingSeconds: activeIdle.workingSeconds,
      };
    })
  );

  return {
    scope,
    from,
    to,
    rows: rows.sort((a, b) => b.workingSeconds - a.workingSeconds),
  };
}

async function buildEmployeeReport({ userId, from, to }) {
  const user = await User.findById(userId).lean();
  const match = buildMatch({ userId, from, to });
  const [activeIdle, topApps, topWebsites, productivity] = await Promise.all([
    getActiveIdleSeconds(match),
    getTopApps(match, 15),
    getTopWebsites(match, 15),
    getProductivity(match),
  ]);

  return {
    scope: "employee",
    employee: user ? { name: user.name, email: user.email } : null,
    from,
    to,
    summary: {
      workingTime: formatDuration(activeIdle.workingSeconds),
      activeTime: formatDuration(activeIdle.activeSeconds),
      idleTime: formatDuration(activeIdle.idleSeconds),
      productivityScore: productivity.score,
    },
    rows: topApps.map((a) => ({
      application: a.app,
      time: formatDuration(a.seconds),
      seconds: a.seconds,
    })),
    topWebsites: topWebsites.map((w) => ({ domain: w.domain, time: formatDuration(w.seconds) })),
  };
}

// --- Exporters ---------------------------------------------------------------

export async function toCsv(report) {
  const rows = report.rows?.length ? report.rows : [{ note: "No data for selected range" }];
  return json2csv(rows);
}

export async function toXlsx(report) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "ActivityWatch Enterprise";
  const sheet = workbook.addWorksheet("Report");

  const rows = report.rows || [];
  if (rows.length) {
    sheet.columns = Object.keys(rows[0]).map((key) => ({ header: key, key, width: 22 }));
    sheet.addRows(rows);
    sheet.getRow(1).font = { bold: true };
  } else {
    sheet.addRow(["No data for selected range"]);
  }
  return workbook.xlsx.writeBuffer();
}

export function toPdf(report) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 40, size: "A4" });
    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    doc.fontSize(18).text("ActivityWatch Enterprise Report", { align: "left" });
    doc.moveDown(0.3);
    doc.fontSize(10).fillColor("#666")
      .text(`Scope: ${report.scope}`)
      .text(`Period: ${new Date(report.from).toLocaleDateString()} - ${new Date(report.to).toLocaleDateString()}`);
    if (report.employee) doc.text(`Employee: ${report.employee.name} (${report.employee.email})`);
    doc.moveDown(0.6).fillColor("#000");

    if (report.summary) {
      doc.fontSize(12).text("Summary");
      doc.fontSize(10)
        .text(`Working time: ${report.summary.workingTime}`)
        .text(`Active time: ${report.summary.activeTime}`)
        .text(`Idle time: ${report.summary.idleTime}`)
        .text(`Productivity: ${report.summary.productivityScore}%`);
      doc.moveDown(0.6);
    }

    const rows = report.rows || [];
    if (rows.length) {
      const headers = Object.keys(rows[0]).filter((k) => !k.endsWith("Seconds") && k !== "seconds");
      doc.fontSize(12).text("Details").moveDown(0.3);
      doc.fontSize(9);
      doc.text(headers.join("   |   "));
      doc.moveTo(doc.x, doc.y).lineTo(555, doc.y).stroke("#ccc");
      doc.moveDown(0.2);
      for (const row of rows) {
        doc.text(headers.map((h) => String(row[h] ?? "")).join("   |   "));
      }
    } else {
      doc.fontSize(10).text("No data for selected range.");
    }

    doc.end();
  });
}

export const EXPORTERS = {
  csv: { fn: toCsv, contentType: "text/csv", ext: "csv" },
  xlsx: {
    fn: toXlsx,
    contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ext: "xlsx",
  },
  pdf: { fn: toPdf, contentType: "application/pdf", ext: "pdf" },
};
