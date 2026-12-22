// Read-only first view of "Im Blick". No chart controllers, polling or local depot history.
const part = name => document.querySelector('[data-module="'+name+'"]');
const percent = new Intl.NumberFormat("de-DE",{style:"percent",maximumFractionDigits:2,signDisplay:"exceptZero"});

export function day({total,covered,return:balance}) {
  if (!Number.isInteger(total) || total < 0 || !Number.isInteger(covered) || covered < 0 || covered > total ||
      (balance !== null && (!Number.isFinite(balance) || covered !== total || !total))) throw Error("Depot");
  const section = part("performance");
  const track = section.querySelector(".trend-balance-track");
  const available = balance !== null;
  const level = Math.min(1,Math.abs(balance)/.05);
  section.dataset.direction = balance > 0 ? "up" : balance < 0 ? "down" : "neutral";
  if (available) track.style.setProperty("--balance-"+section.dataset.direction,level*100+"%");
  section.querySelector("strong").textContent = available ? percent.format(balance) : "–";
  section.querySelector("small").textContent = available ? total+" Positionen" : covered+" von "+total+" bewertbar";
  section.title = "Depot heute · Tagesrendite auf einer Skala von ±5 %";
}

function span(name, label) {
  const item = document.createElement("span");
  if (name) item.className = name;
  if (label !== undefined) item.textContent = label;
  return item;
}

export function indicator(name, data) {
  const m = window.MosaIndicators, chart = window.MosaSessionChart;
  const config = m.configs.find(c => c.id === name);
  const model = chart.withReading(config,m.model(config,data),data.intraday);
  if (!model) throw Error("Index");
  const {value,previous,band,change,time,key,readingSource} = model;
  const section = part(name === "fearGreed" ? "sentiment" : "vix");
  const heading = section.querySelector("h3");
  const missing = !config.sessionChart.snapshots &&
    chart.missingDay(config,"day",chart.view("day",model.history?.slice(-10),data.intraday));
  const state = missing && model.status === "current" ? "stale" : model.status;
  const status = span("",state === "current" ? "✓" : state === "stale" ? "◷" : "!");
  status.dataset.sentimentStatus = "";
  status.dataset.state = state;
  status.title = state === "current" ? "Aktuell" : state === "fetch_failed" ? "Letzter Abruf fehlgeschlagen" :
    missing ? "Nur US-Schluss verfügbar · Tageswerte fehlen" : "Älterer Stand";
  status.setAttribute("aria-label",status.title);
  const title = span("sentiment-title",config.name);
  title.append(status);
  const ranges = m.scale(config);
  const score = document.createElement("strong");
  const label = span("indicator-rating",ranges[band].label);
  label.style.setProperty("--band-color",ranges[band].color);
  const format = n => m.decimal(n,config.digits)+(config.unit ? " "+config.unit : "");
  if (config.labelFirst) score.append(label," · ",format(value));
  else score.append(format(value)," · ",label);
  if (Number.isFinite(change)) score.append(" · "+m.decimal(change*100,2,true)+" %");
  heading.replaceChildren(title,score);

  const info = span("indicator-info");
  const meter = span("sentiment-meter");
  meter.setAttribute("aria-hidden","true");
  meter.style.gridTemplateColumns = ranges.map(b => (b.to-b.from)+"fr").join(" ");
  ranges.forEach((range,i) => {
    const bar = span();
    bar.dataset.sentimentBand = range.label;
    bar.style.setProperty("--band-color",range.color);
    bar.toggleAttribute("data-active",i === band);
    meter.append(bar);
  });
  const marker = document.createElement("i");
  marker.style.left = m.position(config,value)+"%";
  meter.append(marker);
  if (previous) {
    const prior = document.createElement("b");
    prior.className = "prior-marker";
    prior.style.left = m.position(config,previous.value)+"%";
    meter.append(prior);
    meter.toggleAttribute("data-overlap",m.markers(config,value,previous.value,section.clientWidth).overlap);
  }
  const ticks = span("sentiment-scale");
  ticks.toggleAttribute("data-captioned",config.ticks.length === 3);
  for (const [n,text] of config.ticks) {
    const tick = span("",text);
    tick.style.left = m.position(config,n)+"%";
    ticks.append(tick);
  }
  const foot = span("indicator-foot");
  const stamp = readingSource ? "Verzögert · "+m.localStamp.format(time) :
    config.sessionChart.snapshots ? m.localStamp.format(time) : config.stamp+" · "+m.date(key);
  const priorLabel = span("prior-label",previous ? "Vortag "+format(previous.value) : "Vortag fehlt");
  priorLabel.toggleAttribute("data-present",!!previous);
  foot.append(span("",stamp),priorLabel);
  info.append(meter,ticks,foot);
  section.replaceChildren(heading,info);
}
