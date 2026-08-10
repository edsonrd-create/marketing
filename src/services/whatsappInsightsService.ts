import * as d3 from "d3";
import { getWhatsAppWebhookLogs } from "./firebaseService.js";

export interface SentimentDistribution {
  timeframeDays: number;
  startDate: string;
  endDate: string;
  totalMessages: number;
  counts: {
    positive: number;
    neutral: number;
    negative: number;
  };
  percentages: {
    positive: number;
    neutral: number;
    negative: number;
  };
  dailyBreakdown: Array<{
    date: string;
    positive: number;
    neutral: number;
    negative: number;
    total: number;
  }>;
}

export interface SentimentItem {
  key: "positive" | "neutral" | "negative";
  label: string;
  count: number;
  percentage: number;
  color: string;
}

/**
 * Aggregates sentiment data from whatsapp_webhooks for the given number of days (default 30).
 */
export async function aggregateWhatsAppSentiment(days = 30): Promise<SentimentDistribution> {
  const logs = await getWhatsAppWebhookLogs();
  const now = new Date();
  const cutoffTime = now.getTime() - days * 24 * 60 * 60 * 1000;

  const startDateIso = new Date(cutoffTime).toISOString();
  const endDateIso = now.toISOString();

  // Create empty daily buckets for the past N days
  const dailyMap = new Map<
    string,
    { date: string; positive: number; neutral: number; negative: number; total: number }
  >();

  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
    const dateStr = d.toISOString().split("T")[0];
    dailyMap.set(dateStr, { date: dateStr, positive: 0, neutral: 0, negative: 0, total: 0 });
  }

  let positive = 0;
  let neutral = 0;
  let negative = 0;
  let totalMessages = 0;

  for (const log of logs) {
    const logTime = new Date(log.createdAt || log.timestamp || 0).getTime();
    if (isNaN(logTime) || logTime < cutoffTime) {
      continue;
    }

    // Only count incoming messages or message events
    if (log.type && log.type !== "incoming_message") {
      continue;
    }

    totalMessages++;
    const rawSent = (log.sentiment || "neutral").toString().toLowerCase().trim();
    const sentKey: "positive" | "neutral" | "negative" =
      rawSent === "positive" ? "positive" : rawSent === "negative" ? "negative" : "neutral";

    if (sentKey === "positive") positive++;
    else if (sentKey === "negative") negative++;
    else neutral++;

    const dateStr = new Date(logTime).toISOString().split("T")[0];
    const dayEntry = dailyMap.get(dateStr);
    if (dayEntry) {
      dayEntry[sentKey]++;
      dayEntry.total++;
    }
  }

  const calcPct = (val: number) => (totalMessages > 0 ? Number(((val / totalMessages) * 100).toFixed(1)) : 0);

  return {
    timeframeDays: days,
    startDate: startDateIso,
    endDate: endDateIso,
    totalMessages,
    counts: { positive, neutral, negative },
    percentages: {
      positive: calcPct(positive),
      neutral: calcPct(neutral),
      negative: calcPct(negative),
    },
    dailyBreakdown: Array.from(dailyMap.values()),
  };
}

/**
 * Generates an SVG string of a Donut Chart for sentiment distribution using the D3 library.
 */
export function generateD3SentimentDonutChart(data: SentimentDistribution): string {
  const width = 360;
  const height = 280;
  const radius = Math.min(width, height) / 2 - 30;

  const items: SentimentItem[] = [
    { key: "positive", label: "Positivo", count: data.counts.positive, percentage: data.percentages.positive, color: "#10b981" },
    { key: "neutral", label: "Neutro", count: data.counts.neutral, percentage: data.percentages.neutral, color: "#64748b" },
    { key: "negative", label: "Negativo", count: data.counts.negative, percentage: data.percentages.negative, color: "#ef4444" },
  ];

  const pie = d3.pie<SentimentItem>()
    .value((d) => d.count)
    .sort(null);

  const arc = d3.arc<d3.PieArcDatum<SentimentItem>>()
    .innerRadius(radius * 0.55)
    .outerRadius(radius);

  const arcs = pie(items);

  const cx = width / 2;
  const cy = height / 2 - 15;

  let pathsSvg = "";
  let legendSvg = "";

  arcs.forEach((d) => {
    const pathD = arc(d) || "";
    if (d.data.count > 0) {
      pathsSvg += `
        <path d="${pathD}" fill="${d.data.color}" stroke="#0f172a" stroke-width="2">
          <title>${d.data.label}: ${d.data.count} (${d.data.percentage}%)</title>
        </path>
      `;
    }
  });

  // Legend
  items.forEach((item, index) => {
    const xPos = 20 + index * 115;
    const yPos = height - 25;
    legendSvg += `
      <g transform="translate(${xPos}, ${yPos})">
        <rect width="12" height="12" rx="3" fill="${item.color}" />
        <text x="18" y="10" fill="#94a3b8" font-size="11" font-family="sans-serif">${item.label}: ${item.percentage}%</text>
      </g>
    `;
  });

  const totalLabel = `
    <g transform="translate(${cx}, ${cy})">
      <text text-anchor="middle" dy="-5" fill="#f8fafc" font-size="22" font-weight="bold" font-family="sans-serif">${data.totalMessages}</text>
      <text text-anchor="middle" dy="16" fill="#64748b" font-size="11" font-family="sans-serif">mensagens</text>
    </g>
  `;

  return `
    <svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg" class="mx-auto select-none">
      <g transform="translate(${cx}, ${cy})">
        ${pathsSvg}
      </g>
      ${totalLabel}
      ${legendSvg}
    </svg>
  `;
}

/**
 * Generates an SVG string for a 30-day sentiment trend bar chart using the D3 library.
 */
export function generateD3SentimentTrendBarChart(data: SentimentDistribution): string {
  const margin = { top: 30, right: 20, bottom: 45, left: 40 };
  const width = 640;
  const height = 280;
  const innerWidth = width - margin.left - margin.right;
  const innerHeight = height - margin.top - margin.bottom;

  const dates = data.dailyBreakdown.map((d) => d.date);
  const maxTotal = d3.max(data.dailyBreakdown, (d) => d.total) || 5;

  const xScale = d3.scaleBand<string>()
    .domain(dates)
    .range([0, innerWidth])
    .padding(0.2);

  const yScale = d3.scaleLinear()
    .domain([0, maxTotal])
    .nice()
    .range([innerHeight, 0]);

  let barsSvg = "";
  data.dailyBreakdown.forEach((item) => {
    const x = xScale(item.date) || 0;
    const barW = xScale.bandwidth();

    if (item.total === 0) {
      barsSvg += `<rect x="${x}" y="${innerHeight - 2}" width="${barW}" height="2" fill="#334155" rx="1" />`;
      return;
    }

    let currentY = innerHeight;

    if (item.positive > 0) {
      const h = innerHeight - yScale(item.positive);
      currentY -= h;
      barsSvg += `<rect x="${x}" y="${currentY}" width="${barW}" height="${h}" fill="#10b981" rx="1">
        <title>${item.date}: ${item.positive} positivas</title>
      </rect>`;
    }

    if (item.neutral > 0) {
      const h = innerHeight - yScale(item.neutral);
      currentY -= h;
      barsSvg += `<rect x="${x}" y="${currentY}" width="${barW}" height="${h}" fill="#64748b" rx="1">
        <title>${item.date}: ${item.neutral} neutras</title>
      </rect>`;
    }

    if (item.negative > 0) {
      const h = innerHeight - yScale(item.negative);
      currentY -= h;
      barsSvg += `<rect x="${x}" y="${currentY}" width="${barW}" height="${h}" fill="#ef4444" rx="1">
        <title>${item.date}: ${item.negative} negativas</title>
      </rect>`;
    }
  });

  const yTicks = yScale.ticks(4);
  let yAxisSvg = "";
  yTicks.forEach((tick) => {
    const y = yScale(tick);
    yAxisSvg += `
      <line x1="0" y1="${y}" x2="${innerWidth}" y2="${y}" stroke="#334155" stroke-dasharray="3,3" stroke-width="1"/>
      <text x="-8" y="${y + 4}" fill="#64748b" font-size="10" text-anchor="end" font-family="sans-serif">${tick}</text>
    `;
  });

  let xAxisSvg = "";
  dates.forEach((dateStr, i) => {
    if (i % 5 === 0 || i === dates.length - 1) {
      const x = (xScale(dateStr) || 0) + xScale.bandwidth() / 2;
      const formattedDate = dateStr.slice(5).replace("-", "/");
      xAxisSvg += `
        <text x="${x}" y="${innerHeight + 18}" fill="#64748b" font-size="10" text-anchor="middle" font-family="sans-serif">${formattedDate}</text>
      `;
    }
  });

  return `
    <svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg" class="w-full max-w-full select-none">
      <g transform="translate(${margin.left}, ${margin.top})">
        ${yAxisSvg}
        ${barsSvg}
        ${xAxisSvg}
      </g>
    </svg>
  `;
}

/**
 * Returns a complete HTML page with D3 visualizations and aggregated stats for WhatsApp Sentiment Insights.
 */
export function generateSentimentInsightsHtml(
  data: SentimentDistribution,
  donutSvg: string,
  trendSvg: string,
): string {
  return `<!DOCTYPE html>
<html lang="pt-BR" class="dark">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Análise de Sentimento WhatsApp — Marketing Brain</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css">
  <script>
    tailwind.config = {
      darkMode: 'class',
      theme: {
        extend: {
          colors: {
            brand: { 500: '#3b82f6', 600: '#2563eb' }
          }
        }
      }
    }
  </script>
</head>
<body class="bg-slate-950 text-slate-100 min-h-screen font-sans antialiased">
  <header class="border-b border-slate-800 bg-slate-900/80 backdrop-blur sticky top-0 z-50 px-6 py-4 flex items-center justify-between">
    <div class="flex items-center gap-3">
      <a href="/" class="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors">
        <i class="fa-solid fa-arrow-left"></i>
      </a>
      <div>
        <h1 class="text-lg font-bold text-slate-100 flex items-center gap-2">
          <i class="fa-brands fa-whatsapp text-emerald-400"></i>
          Insights de Sentimento das Mensagens
        </h1>
        <p class="text-xs text-slate-400">Agregação D3.js — Últimos ${data.timeframeDays} dias (${data.startDate.split("T")[0]} a ${data.endDate.split("T")[0]})</p>
      </div>
    </div>
    <div class="flex items-center gap-2">
      <a href="/api/whatsapp/insights?format=json" class="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-200 flex items-center gap-1.5 transition-all">
        <i class="fa-solid fa-code text-amber-400"></i> Exportar API JSON
      </a>
      <a href="/api/whatsapp/conversations?exportFormat=csv&includeSummary=true" class="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-200 flex items-center gap-1.5 transition-all">
        <i class="fa-solid fa-file-csv text-emerald-400"></i> Exportar CSV
      </a>
    </div>
  </header>

  <main class="max-w-7xl mx-auto px-6 py-8 space-y-8">
    <!-- Top KPI Grid -->
    <div class="grid grid-cols-1 md:grid-cols-4 gap-4">
      <div class="bg-slate-900/90 border border-slate-800 rounded-xl p-5">
        <div class="flex items-center justify-between text-slate-400 mb-2">
          <span class="text-xs font-medium">Total de Mensagens (30D)</span>
          <i class="fa-solid fa-comments text-blue-400"></i>
        </div>
        <div class="text-2xl font-bold text-slate-100">${data.totalMessages}</div>
        <span class="text-[11px] text-slate-500">Analisadas via WhatsApp Webhook</span>
      </div>

      <div class="bg-slate-900/90 border border-slate-800 rounded-xl p-5">
        <div class="flex items-center justify-between text-slate-400 mb-2">
          <span class="text-xs font-medium">Sentimento Positivo</span>
          <i class="fa-solid fa-circle-check text-emerald-400"></i>
        </div>
        <div class="text-2xl font-bold text-emerald-400">${data.percentages.positive}%</div>
        <span class="text-[11px] text-slate-400">${data.counts.positive} mensagens</span>
      </div>

      <div class="bg-slate-900/90 border border-slate-800 rounded-xl p-5">
        <div class="flex items-center justify-between text-slate-400 mb-2">
          <span class="text-xs font-medium">Sentimento Neutro</span>
          <i class="fa-solid fa-minus text-slate-400"></i>
        </div>
        <div class="text-2xl font-bold text-slate-300">${data.percentages.neutral}%</div>
        <span class="text-[11px] text-slate-400">${data.counts.neutral} mensagens</span>
      </div>

      <div class="bg-slate-900/90 border border-slate-800 rounded-xl p-5">
        <div class="flex items-center justify-between text-slate-400 mb-2">
          <span class="text-xs font-medium">Sentimento Negativo</span>
          <i class="fa-solid fa-triangle-exclamation text-rose-400"></i>
        </div>
        <div class="text-2xl font-bold text-rose-400">${data.percentages.negative}%</div>
        <span class="text-[11px] text-slate-400">${data.counts.negative} mensagens</span>
      </div>
    </div>

    <!-- Charts Section -->
    <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
      <!-- Donut Chart -->
      <div class="bg-slate-900/90 border border-slate-800 rounded-xl p-6 flex flex-col justify-between">
        <div>
          <h3 class="text-sm font-semibold text-slate-200 mb-1 flex items-center gap-2">
            <i class="fa-solid fa-chart-pie text-emerald-400"></i>
            Distribuição Geral de Sentimento
          </h3>
          <p class="text-xs text-slate-400 mb-4">Gráfico D3.js de Rosca para os últimos ${data.timeframeDays} dias</p>
        </div>
        <div class="py-2">
          ${donutSvg}
        </div>
        <div class="mt-4 pt-4 border-t border-slate-800 flex justify-around text-center text-xs">
          <div>
            <span class="block text-emerald-400 font-bold">${data.counts.positive}</span>
            <span class="text-slate-400">Positivas</span>
          </div>
          <div>
            <span class="block text-slate-300 font-bold">${data.counts.neutral}</span>
            <span class="text-slate-400">Neutras</span>
          </div>
          <div>
            <span class="block text-rose-400 font-bold">${data.counts.negative}</span>
            <span class="text-slate-400">Negativas</span>
          </div>
        </div>
      </div>

      <!-- Trend Bar Chart -->
      <div class="lg:col-span-2 bg-slate-900/90 border border-slate-800 rounded-xl p-6 flex flex-col justify-between">
        <div>
          <h3 class="text-sm font-semibold text-slate-200 mb-1 flex items-center gap-2">
            <i class="fa-solid fa-chart-column text-blue-400"></i>
            Evolução Diária de Mensagens por Sentimento
          </h3>
          <p class="text-xs text-slate-400 mb-4">Barras empilhadas D3.js por dia no período de 30 dias</p>
        </div>
        <div class="overflow-x-auto">
          ${trendSvg}
        </div>
        <div class="mt-4 pt-4 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400">
          <div class="flex items-center gap-4">
            <span class="flex items-center gap-1.5"><span class="w-3 h-3 rounded bg-emerald-500 inline-block"></span> Positivo</span>
            <span class="flex items-center gap-1.5"><span class="w-3 h-3 rounded bg-slate-500 inline-block"></span> Neutro</span>
            <span class="flex items-center gap-1.5"><span class="w-3 h-3 rounded bg-rose-500 inline-block"></span> Negativo</span>
          </div>
          <span>Passe o mouse sobre as barras para ver detalhes</span>
        </div>
      </div>
    </div>

    <!-- Daily Breakdown Table -->
    <div class="bg-slate-900/90 border border-slate-800 rounded-xl p-6">
      <h3 class="text-sm font-semibold text-slate-200 mb-4 flex items-center gap-2">
        <i class="fa-solid fa-table-list text-amber-400"></i>
        Detalhamento Diário do Período (${data.timeframeDays} dias)
      </h3>
      <div class="overflow-x-auto">
        <table class="w-full text-left text-xs text-slate-300">
          <thead class="bg-slate-800/60 text-slate-400 uppercase font-mono text-[11px]">
            <tr>
              <th class="px-4 py-3 rounded-l">Data</th>
              <th class="px-4 py-3">Total</th>
              <th class="px-4 py-3 text-emerald-400">Positivas</th>
              <th class="px-4 py-3 text-slate-400">Neutras</th>
              <th class="px-4 py-3 text-rose-400">Negativas</th>
              <th class="px-4 py-3 rounded-r text-right">Proporção Positiva</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-800">
            ${data.dailyBreakdown
              .filter((d) => d.total > 0)
              .reverse()
              .map((row) => {
                const posPct = row.total > 0 ? ((row.positive / row.total) * 100).toFixed(0) : "0";
                return `
                  <tr class="hover:bg-slate-800/40 transition-colors">
                    <td class="px-4 py-3 font-mono font-medium text-slate-200">${row.date}</td>
                    <td class="px-4 py-3 font-semibold text-slate-100">${row.total}</td>
                    <td class="px-4 py-3 text-emerald-400 font-medium">${row.positive}</td>
                    <td class="px-4 py-3 text-slate-400">${row.neutral}</td>
                    <td class="px-4 py-3 text-rose-400 font-medium">${row.negative}</td>
                    <td class="px-4 py-3 text-right">
                      <span class="px-2 py-0.5 rounded ${Number(posPct) >= 50 ? "bg-emerald-500/20 text-emerald-300" : "bg-slate-800 text-slate-400"}">
                        ${posPct}%
                      </span>
                    </td>
                  </tr>
                `;
              })
              .join("") ||
              `<tr><td colspan="6" class="px-4 py-6 text-center text-slate-500">Nenhuma mensagem registrada nos últimos 30 dias.</td></tr>`}
          </tbody>
        </table>
      </div>
    </div>
  </main>
</body>
</html>`;
}
