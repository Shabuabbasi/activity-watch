import { json2csv } from "json-2-csv";
import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import { User } from "../models/User.js";
import {
  buildMatch,
  getTopApps,
  getTopWebsites,
  getProductivity,
  getProductivityForUsers,
} from "./activityService.js";
import { formatDuration } from "../utils/time.js";
import { getAttendance, getAttendanceForUsers } from "./attendanceService.js";

// Build a structured report for one employee or the whole company.
export async function buildReport({ scope, userId, from, to }) {
  if (scope === "employee") {
    return buildEmployeeReport({ userId, from, to });
  }

  // Company-wide: one row per employee plus company totals.
  //
  // Previously this ran getProductivity (a getTopApps aggregate + a
  // Category.find()) once per employee via an awaited call inside .map() — an
  // N+1 pattern on top of the one already fixed in getAttendanceForUsers.
  // getProductivityForUsers computes the same score/breakdown for every
  // employee from one aggregation + one category lookup instead.
  const employees = await User.find({ role: "employee" }).lean();
  const userIds = employees.map((emp) => emp._id);
  const [attendanceByUser, productivityByUser] = await Promise.all([
    getAttendanceForUsers({ userIds, from, to }),
    getProductivityForUsers(userIds, { from, to }),
  ]);

  const rows = employees.map((emp) => {
    const key = String(emp._id);
    const productivity = productivityByUser.get(key);
    const attendance = attendanceByUser.get(key);
    return {
      employee: emp.name,
      email: emp.email,
      // Tracked time, kept under the original column name for compatibility.
      workingTime: formatDuration(attendance.trackedSeconds),
      activeTime: formatDuration(attendance.activeSeconds),
      idleTime: formatDuration(attendance.afkSeconds),
      netWorkingTime: formatDuration(attendance.netWorkingSeconds),
      confirmedIdleTime: formatDuration(attendance.confirmedIdleSeconds),
      breakTime: formatDuration(attendance.breakSeconds),
      meetingTime: formatDuration(attendance.meetingSeconds),
      productivityScore: productivity.score,
      workingSeconds: attendance.trackedSeconds,
      netWorkingSeconds: attendance.netWorkingSeconds,
    };
  });

  return {
    scope,
    from,
    to,
    rows: rows.sort((a, b) => b.netWorkingSeconds - a.netWorkingSeconds),
  };
}

async function buildEmployeeReport({ userId, from, to }) {
  const user = await User.findById(userId).lean();
  const match = buildMatch({ userId, from, to });
  const [attendance, topApps, topWebsites, productivity] = await Promise.all([
    getAttendance({ userId, from, to }),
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
      workingTime: formatDuration(attendance.trackedSeconds),
      activeTime: formatDuration(attendance.activeSeconds),
      idleTime: formatDuration(attendance.afkSeconds),
      netWorkingTime: formatDuration(attendance.netWorkingSeconds),
      confirmedIdleTime: formatDuration(attendance.confirmedIdleSeconds),
      breakTime: formatDuration(attendance.breakSeconds),
      passiveTime: formatDuration(attendance.passiveSeconds),
      meetingTime: formatDuration(attendance.meetingSeconds),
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

// Employee reports track apps and websites separately; combine them into one
// labelled list (Application/Website + name + time) so exports show both.
function buildExportRows(report) {
  if (report.scope !== "employee") return report.rows || [];
  const appRows = (report.rows || []).map((r) => ({ type: "Application", name: r.application, time: r.time }));
  const webRows = (report.topWebsites || []).map((w) => ({ type: "Website", name: w.domain, time: w.time }));
  return [...appRows, ...webRows];
}

export async function toCsv(report) {
  const rows = buildExportRows(report);
  return json2csv(rows.length ? rows : [{ note: "No data for selected range" }]);
}

export async function toXlsx(report) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "ActivityWatch Enterprise";
  const sheet = workbook.addWorksheet("Report");

  const rows = buildExportRows(report);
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
        .text(`Tracked time: ${report.summary.workingTime}`)
        .text(`Net working time: ${report.summary.netWorkingTime}`)
        .text(`Active time: ${report.summary.activeTime}`)
        .text(`Passive (reading/reviewing): ${report.summary.passiveTime}`)
        .text(`Meeting time: ${report.summary.meetingTime}`)
        .text(`Confirmed idle: ${report.summary.confirmedIdleTime}`)
        .text(`Break time: ${report.summary.breakTime}`)
        .text(`Productivity: ${report.summary.productivityScore}%`);
      doc.moveDown(0.6);
    }

    const rows = buildExportRows(report);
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
