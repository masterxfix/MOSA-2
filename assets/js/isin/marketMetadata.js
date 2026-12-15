"use strict";
// Generated from config/market_metadata.json by scripts/build_pages.py.
const venues = new Map([
  ["XFRA", {"name": "Frankfurt", "icon": "frankfurt.ico"}],
  ["XOSL", {"name": "Oslo", "icon": "euronext.ico", "listingName": "Oslo Børs"}],
  ["XPAR", {"name": "Paris", "icon": "euronext.ico"}],
  ["XAMS", {"name": "Amsterdam", "icon": "euronext.ico"}],
  ["XBRU", {"name": "Brüssel", "icon": "euronext.ico"}],
  ["XMIL", {"name": "Mailand", "icon": "euronext.ico"}],
  ["XGAT", {"name": "Tradegate", "icon": "tradegate.png"}],
  ["XGRM", {"name": "Tradegate", "icon": "tradegate.png"}],
  ["TGAT", {"name": "Tradegate", "icon": "tradegate.png"}],
  ["XETR", {"name": "Xetra", "icon": "xetra.ico"}],
  ["XETA", {"name": "Xetra", "icon": "xetra.ico"}],
  ["XHKG", {"name": "Hongkong", "icon": "hkex.png"}],
  ["XASX", {"name": "ASX Sydney"}],
  ["XNYS", {"name": "NYSE"}],
  ["XLON", {"name": "London (AIM)"}],
  ["XCNQ", {"name": "Canadian Securities Exchange"}],
  ["XNAS", {"name": "Nasdaq"}],
]);
const instruments = new Map([
  ["AU000000DRO2", {"alias": "DRO"}],
  ["DE000FRE5EN2", {"alias": "FRE"}],
  ["GB00B0130H42", {"alias": "ITM"}],
  ["CA57778R1001", {"alias": "MaxP"}],
  ["NO0010081235", {"logo": ["Aktie", "logo", "light"]}],
  ["DE0005936124", {"logo": ["Aktie", "logo", "light"]}],
  ["DE000A0JBPG2", {"alias": "PNE", "logo": ["Aktie", "logo", "light"]}],
  ["DE0007030009", {"alias": "RHM"}],
  ["US76655K1034", {"alias": "RGTI"}],
  ["IE000YYE6WK5", {"alias": "V.Def"}],
  ["US67066G1040", {"alias": "NVDA"}],
  ["US68389X1054", {"alias": "ORCL"}],
  ["US7739031091", {"alias": "ROK"}],
  ["IE00BMYDM794", {"alias": "L&G H₂", "logo": ["ETF", "symbol", ""]}],
]);
function instrumentInfo(isin) { return instruments.get(isin); }
function venueInfo(mic) { return venues.get(mic) ?? {name:mic}; }
module.exports = { instrumentInfo, venueInfo };
