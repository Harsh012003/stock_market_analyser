// Peer groups by what a company actually sells. Yahoo's industry labels are too coarse for this:
// they put Ashok Leyland with farm machinery and Tata's truck business with Maruti.
// A company that belongs in no group falls back to Yahoo's industry, and the page says so.
const GROUPS = {
  "Trucks and buses": "TMCV ASHOKLEY FORCEMOT SMLMAH OLECTRA",
  "Passenger cars": "MARUTI M&M TMPV HYUNDAI",
  "Two and three wheelers": "BAJAJ-AUTO HEROMOTOCO TVSMOTOR EICHERMOT ATHERENERG OLAELEC ATULAUTO",
  "Tractors and farm machinery": "ESCORTS VSTTILLERS INDOFARM SWARAJENG",
  "Construction equipment": "ACE AJAXENGG BEML TIL",
  "Tyres": "MRF APOLLOTYRE BALKRISIND CEATLTD JKTYRE TVSSRICHAK",
  "Auto parts": "MOTHERSON BOSCHLTD BHARATFORG UNOMINDA SONACOMS ENDURANCE SCHAEFFLER ZFCVINDIA JBMA SANSERA CRAFTSMAN",
  "Batteries": "EXIDEIND ARE&M HBLENGINE",
  "Large IT services": "TCS INFY HCLTECH WIPRO TECHM LTM",
  "Mid-size IT services": "PERSISTENT COFORGE MPHASIS HEXT BSOFT SONATSOFTW ZENSARTECH CYIENT HAPPSTMNDS",
  "Engineering R&D services": "LTTS KPITTECH TATAELXSI TATATECH CYIENT",
  "Large private banks": "HDFCBANK ICICIBANK KOTAKBANK AXISBANK INDUSINDBK",
  "Mid-size private banks": "IDFCFIRSTB FEDERALBNK YESBANK RBLBANK KARURVYSYA CUB KTKBANK SOUTHBANK DCBBANK",
  "Government banks": "SBIN BANKBARODA PNB CANBK UNIONBANK INDIANB BANKINDIA IOB CENTRALBK MAHABANK",
  "Small finance banks": "AUBANK EQUITASBNK UJJIVANSFB JSFB ESAFSFB SURYODAY",
  "Consumer and vehicle lenders": "BAJFINANCE CHOLAFIN SHRIRAMFIN M&MFIN SUNDARMFIN ABCAPITAL LTF TATACAP",
  "Gold loan companies": "MUTHOOTFIN MANAPPURAM IIFL",
  "Housing finance": "LICHSGFIN BAJAJHFL PNBHOUSING CANFINHOME AADHARHFC AAVAS HOMEFIRST",
  "Power and infrastructure lenders": "PFC RECLTD IREDA IRFC HUDCO",
  "Life insurance": "LICI SBILIFE HDFCLIFE",
  "General and health insurance": "ICICIGI GICRE NIACL STARHEALTH NIVABUPA GODIGIT",
  "Mutual fund companies": "HDFCAMC NAM-INDIA ABSLAMC UTIAMC ICICIAMC",
  "Stock brokers": "ANGELONE MOTILALOFS GROWW 5PAISA GEOJITFSL",
  "Stock exchanges and depositories": "BSE MCX CDSL",
  "Oil refining and fuel retail": "RELIANCE IOC BPCL HINDPETRO MRPL CHENNPETRO",
  "Oil and gas producers": "ONGC OIL",
  "Gas distribution": "GAIL PETRONET IGL MGL ATGL",
  "Power generation": "NTPC TATAPOWER ADANIPOWER JSWENERGY NHPC SJVN TORNTPOWER CESC",
  "Renewable power": "ADANIGREEN NTPCGREEN ACMESOLAR",
  "Power transmission": "POWERGRID ADANIENSOL",
  "Solar and wind equipment": "SUZLON INOXWIND WAAREEENER PREMIERENE",
  "Coal and mining": "COALINDIA NMDC GMDCLTD MOIL",
  "Steel": "TATASTEEL JSWSTEEL SAIL JINDALSTEL JSL",
  "Aluminium, zinc and copper": "HINDALCO VEDL NATIONALUM HINDZINC HINDCOPPER",
  "Cement": "ULTRACEMCO SHREECEM AMBUJACEM ACC DALBHARAT JKCEMENT RAMCOCEM JKLAKSHMI NUVOCO",
  "Everyday consumer goods": "HINDUNILVR DABUR MARICO GODREJCP COLPAL EMAMILTD PGHH",
  "Packaged food": "NESTLEIND BRITANNIA TATACONSUM BIKAJI ZYDUSWELL",
  "Cigarettes": "ITC GODFRYPHLP VSTIND",
  "Beer and spirits": "UNITDSPR RADICO UBL ABDL TI",
  "Paints": "ASIANPAINT BERGEPAINT KANSAINER INDIGOPNTS",
  "Jewellery and watches": "TITAN KALYANKJIL SENCO PCJEWELLER THANGAMAYL",
  "Supermarkets": "DMART VMM VMART",
  "Fashion retail": "TRENT ABFRL ABLBL SHOPERSTOP",
  "Restaurants": "JUBLFOOD DEVYANI SAPPHIRE WESTLIFE RBA",
  "Online platforms": "ETERNAL SWIGGY NYKAA MEESHO",
  "Large pharma": "SUNPHARMA DRREDDY CIPLA LUPIN AUROPHARMA ZYDUSLIFE TORNTPHARM MANKIND ALKEM",
  "Hospitals": "APOLLOHOSP MAXHEALTH FORTIS NH MEDANTA ASTERDM KIMS",
  "Diagnostic labs": "LALPATHLAB METROPOLIS THYROCARE VIJAYA",
  "Mobile operators": "BHARTIARTL IDEA BHARTIHEXA",
  "Telecom towers": "INDUSTOWER",
  "Airlines": "INDIGO",
  "Hotels": "INDHOTEL EIHOTEL CHALET LEMONTREE ITCHOTELS",
  "Large engineering and construction": "LT KEC KPIL NCC AFCONS",
  "Road builders": "HGINFRA PNCINFRA KNRCON GRINFRA ASHOKA DBL IRB",
  "Railway construction": "RVNL IRCON RITES RAILTEL",
  "Property developers": "DLF LODHA GODREJPROP OBEROIRLTY PRESTIGE PHOENIXLTD BRIGADE SOBHA",
  "Defence electronics and aircraft": "HAL BEL BDL DATAPATTNS",
  "Shipbuilders": "MAZDOCK COCHINSHIP GRSE",
  "Electrical equipment": "SIEMENS ABB CGPOWER POWERINDIA BHEL GVT&D",
  "Cables and wires": "POLYCAB KEI FINCABLES RRKABEL",
  "Home appliances and fans": "HAVELLS VOLTAS BLUESTARCO CROMPTON WHIRLPOOL VGUARD",
  "Contract electronics": "DIXON AMBER KAYNES SYRMA",
  "Speciality chemicals": "PIDILITIND SRF AARTIIND DEEPAKNTR NAVINFLUOR ATUL VINATIORGA",
  "Fertilisers and crop protection": "UPL PIIND COROMANDEL CHAMBLFERT FACT RCF",
  "Ports": "ADANIPORTS JSWINFRA GPPL",
  "Logistics": "CONCOR DELHIVERY BLUEDART TCI VRLLOG",
};
for (const [k, v] of Object.entries(GROUPS)) GROUPS[k] = v.split(" ");

/** Groups a stock belongs to, as NSE symbols without a suffix. The first group wins. */
export function findPeerGroup(symbol, bseToNse = {}) {
  const base = (bseToNse[symbol] || symbol).replace(/\.(NS|BO)$/i, "");
  for (const [name, members] of Object.entries(GROUPS)) {
    if (members.includes(base)) return { name, members: members.filter((m) => m !== base) };
  }
  return null;
}

/** Closest in size first, so a giant isn't compared with a tiny company when there is a choice. */
export function closestBySize(candidates, targetCapCr, limit) {
  const distance = (c) =>
    c.marketCapCr > 0 && targetCapCr > 0 ? Math.abs(Math.log(c.marketCapCr / targetCapCr)) : 99;
  return [...candidates].sort((a, b) => distance(a) - distance(b)).slice(0, limit);
}

export { GROUPS };
