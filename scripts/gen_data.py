"""Génère le référentiel des pays/émetteurs (js/data.js) et la carte (data/world.json)."""
import json, datetime, sys, unicodedata
import pycountry, pycountry_convert as pcc
from babel import Locale
from babel.numbers import get_territory_currencies, get_currency_name
from babel.languages import get_official_languages

OUT = sys.argv[1]
fr = Locale('fr'); en = Locale('en')
TODAY = datetime.date.today()

UN = set("""AFG ALB DZA AND AGO ATG ARG ARM AUS AUT AZE BHS BHR BGD BRB BLR BEL BLZ BEN BTN BOL BIH BWA BRA BRN BGR BFA BDI CPV KHM CMR CAN CAF TCD CHL CHN COL COM COG CRI CIV HRV CUB CYP CZE PRK COD DNK DJI DMA DOM ECU EGY SLV GNQ ERI EST SWZ ETH FJI FIN FRA GAB GMB GEO DEU GHA GRC GRD GTM GIN GNB GUY HTI HND HUN ISL IND IDN IRN IRQ IRL ISR ITA JAM JPN JOR KAZ KEN KIR KWT KGZ LAO LVA LBN LSO LBR LBY LIE LTU LUX MDG MWI MYS MDV MLI MLT MHL MRT MUS MEX FSM MDA MCO MNG MNE MAR MOZ MMR NAM NRU NPL NLD NZL NIC NER NGA MKD NOR OMN PAK PLW PAN PNG PRY PER PHL POL PRT QAT KOR ROU RUS RWA KNA LCA VCT WSM SMR STP SAU SEN SRB SYC SLE SGP SVK SVN SLB SOM ZAF SSD ESP LKA SDN SUR SWE CHE SYR TJK TZA THA TLS TGO TON TTO TUN TUR TKM TUV UGA UKR ARE GBR USA URY UZB VUT VEN VNM YEM ZMB ZWE""".split())
assert len(UN) == 193, len(UN)
OBS = {'VAT', 'PSE'}
# États à reconnaissance limitée (custom ids pour ceux sans ISO)
PARTIAL = {'TWN', 'XKX', 'ESH', 'SOL', 'PMR'}
# Territoires qui émettent (ou ont émis récemment) leurs propres billets
TERR_ISSUERS = {'HKG','MAC','BMU','CYM','FLK','GIB','SHN','JEY','GGY','IMN','FRO','ABW','CUW','SXM','PYF','NCL','WLF','COK'}

CUSTOM = {
  'XKX': dict(iso2='XK', fr='Kosovo', en='Kosovo', cont='EU'),
  'SOL': dict(iso2='', fr='Somaliland', en='Somaliland', cont='AF', cur=['SLSH'], curfr={'SLSH':'shilling du Somaliland'}, kw=['SOMALILAND','BAANKA SOMALILAND']),
  'PMR': dict(iso2='', fr='Transnistrie', en='Transnistria', cont='EU', cur=['PRB'], curfr={'PRB':'rouble transnistrien'}, kw=['ПРИДНЕСТРОВ','PRIDNESTROV','TRANSNISTRIA'], pt=[29.4, 47.1]),
}
POINTS = {'TUV': [179.2, -8.5], 'GIB': [-5.35, 36.14], 'PMR': [29.4, 47.1], 'BHR':[50.55,26.05], 'MLT':[14.45,35.9]}

# Pays sans billet propre actuellement -> conseil
NO_OWN = {
 'AND': "Utilise l'euro. Billets historiques rares (1936). Un billet en euro rattaché à Andorre fait l'affaire.",
 'MCO': "Utilise l'euro. Seuls existent des billets de nécessité de 1920.",
 'SMR': "Utilise l'euro ; pas de billet national.",
 'VAT': "Utilise l'euro ; pas de billet national.",
 'MNE': "Utilise l'euro. Billets historiques du royaume (perper, 1912-1914).",
 'XKX': "Utilise l'euro ; pas de billet national.",
 'LIE': "Utilise le franc suisse. Billets historiques en heller (1920).",
 'ECU': "Utilise le dollar US depuis 2000 ; les billets en sucre (avant 2000) sont faciles à trouver.",
 'SLV': "Utilise le dollar US depuis 2001 ; les billets en colón sont faciles à trouver.",
 'PAN': "Utilise le dollar US (le balboa n'existe qu'en pièces) ; billets de 1941 très rares.",
 'TLS': "Utilise le dollar US ; billets historiques du Timor portugais (pataca, escudo).",
 'MHL': "Utilise le dollar US ; pas de billet national.",
 'FSM': "Utilise le dollar US ; pas de billet national.",
 'PLW': "Utilise le dollar US ; pas de billet national.",
 'KIR': "Utilise le dollar australien ; pas de billet national.",
 'NRU': "Utilise le dollar australien ; pas de billet national.",
 'TUV': "Utilise le dollar australien ; pas de billet national.",
 'PSE': "Utilise le shekel et le dinar jordanien ; billets historiques du Palestine Currency Board (1927-1948).",
 'ESH': "Pas de billet officiel (dirham marocain utilisé).",
}

UNIONS = {
 'EUR': dict(nom='Zone euro', membres='AUT BEL BGR HRV CYP EST FIN FRA DEU GRC IRL ITA LVA LTU LUX MLT NLD PRT SVK SVN ESP'.split(),
             utilisateurs='AND MCO SMR VAT MNE XKX'.split()),
 'XOF': dict(nom='Franc CFA (BCEAO, Afrique de l\'Ouest)', membres='BEN BFA CIV GNB MLI NER SEN TGO'.split()),
 'XAF': dict(nom='Franc CFA (BEAC, Afrique centrale)', membres='CMR CAF TCD COG GNQ GAB'.split()),
 'XCD': dict(nom='Dollar des Caraïbes orientales (ECCB)', membres='ATG DMA GRD KNA LCA VCT AIA MSR'.split()),
 'XPF': dict(nom='Franc CFP (IEOM, Pacifique)', membres='PYF NCL WLF'.split()),
 'XCG': dict(nom='Florin caribéen (Curaçao et Saint-Martin)', membres='CUW SXM'.split()),
}

# Mots-clés supplémentaires utiles pour l'OCR (banques centrales, inscriptions fréquentes)
KW = {
 'GBR': ['BANK OF ENGLAND','BANK OF SCOTLAND','ROYAL BANK OF SCOTLAND','CLYDESDALE','ULSTER BANK','DANSKE BANK','BANK OF IRELAND UK','POUNDS STERLING'],
 'USA': ['FEDERAL RESERVE','UNITED STATES OF AMERICA','THE UNITED STATES'],
 'FRA': ['BANQUE DE FRANCE'], 'DEU': ['DEUTSCHE BUNDESBANK','REICHSBANK','DEUTSCHE MARK'],
 'CHE': ['SCHWEIZERISCHE NATIONALBANK','BANQUE NATIONALE SUISSE'], 'BEL': ['BANQUE NATIONALE DE BELGIQUE','NATIONALE BANK VAN BELGIE'],
 'NLD': ['NEDERLANDSCHE BANK'], 'ITA': ["BANCA D'ITALIA",'LIRE'], 'ESP': ['BANCO DE ESPAÑA','BANCO DE ESPANA','PESETAS'],
 'PRT': ['BANCO DE PORTUGAL','ESCUDOS'], 'CAN': ['BANK OF CANADA','BANQUE DU CANADA'], 'AUS': ['RESERVE BANK OF AUSTRALIA'],
 'NZL': ['RESERVE BANK OF NEW ZEALAND'], 'IND': ['RESERVE BANK OF INDIA'], 'JPN': ['BANK OF JAPAN','NIPPON GINKO'],
 'CHN': ["PEOPLE'S BANK OF CHINA",'ZHONGGUO RENMIN YINHANG','RENMINBI'], 'BRA': ['BANCO CENTRAL DO BRASIL','REAIS'],
 'MEX': ['BANCO DE MEXICO','BANCO DE MÉXICO'], 'ARG': ['BANCO CENTRAL DE LA REPUBLICA ARGENTINA'],
 'RUS': ['БАНК РОССИИ','BANK ROSSII','БИЛЕТ БАНКА РОССИИ'], 'UKR': ['НАЦІОНАЛЬНИЙ БАНК УКРАЇНИ','HRYVEN','ГРИВЕНЬ'],
 'POL': ['NARODOWY BANK POLSKI','ZŁOTYCH','ZLOTYCH'], 'CZE': ['ČESKÁ NÁRODNÍ BANKA','CESKA NARODNI BANKA','KORUN ČESKÝCH'],
 'HUN': ['MAGYAR NEMZETI BANK','FORINT'], 'ROU': ['BANCA NAŢIONALĂ A ROMÂNIEI','BANCA NATIONALA A ROMANIEI','LEI'],
 'TUR': ['TÜRKİYE CUMHURİYET MERKEZ BANKASI','TURKIYE CUMHURIYET MERKEZ','TÜRK LİRASI'], 'SWE': ['SVERIGES RIKSBANK','KRONOR'],
 'NOR': ['NORGES BANK'], 'DNK': ['DANMARKS NATIONALBANK'], 'ISL': ['SEÐLABANKI ÍSLANDS','SEDLABANKI'],
 'ZAF': ['SOUTH AFRICAN RESERVE BANK','SUID-AFRIKAANSE RESERWEBANK'], 'EGY': ['CENTRAL BANK OF EGYPT'],
 'MAR': ['BANK AL-MAGHRIB','BANK AL MAGHRIB'], 'TUN': ['BANQUE CENTRALE DE TUNISIE'], 'DZA': ["BANQUE D'ALGERIE","BANQUE D'ALGÉRIE"],
 'IDN': ['BANK INDONESIA','RUPIAH'], 'THA': ['BANK OF THAILAND'], 'PHL': ['BANGKO SENTRAL NG PILIPINAS','PISO'],
 'KOR': ['BANK OF KOREA'], 'PRK': ['조선중앙은행'], 'VNM': ['NGÂN HÀNG NHÀ NƯỚC VIỆT NAM','NGAN HANG NHA NUOC','ĐỒNG'],
 'HKG': ['HONGKONG AND SHANGHAI BANKING','STANDARD CHARTERED BANK','BANK OF CHINA (HONG KONG)','HONG KONG'],
 'MAC': ['BANCO NACIONAL ULTRAMARINO','BANCO DA CHINA','PATACAS'], 'SGP': ['MONETARY AUTHORITY OF SINGAPORE','BOARD OF COMMISSIONERS OF CURRENCY'],
 'JEY': ['STATES OF JERSEY'], 'GGY': ['STATES OF GUERNSEY'], 'IMN': ['ISLE OF MAN GOVERNMENT'],
 'FRO': ['FØROYAR','FOROYAR'], 'PYF': ["INSTITUT D'EMISSION D'OUTRE-MER","INSTITUT D'ÉMISSION D'OUTRE-MER"],
 'CUW': ['CENTRALE BANK VAN CURAÇAO EN SINT MAARTEN'], 'ABW': ['CENTRALE BANK VAN ARUBA'],
 'TWN': ['CENTRAL BANK OF CHINA','中央銀行','TAIWAN'], 'ISR': ['BANK OF ISRAEL','SHEQALIM'],
 'IRN': ['BANK MARKAZI','CENTRAL BANK OF THE ISLAMIC REPUBLIC OF IRAN','RIALS'],
}

# Inscriptions en écritures non latines (banques centrales, noms de pays tels qu'imprimés)
NATIVE = {
 'RUS':['БАНК РОССИИ','БИЛЕТ БАНКА РОССИИ','РОССИЯ'], 'UKR':['УКРАЇНА','НАЦІОНАЛЬНИЙ БАНК УКРАЇНИ','ГРИВЕНЬ'],
 'BLR':['НАЦЫЯНАЛЬНЫ БАНК','БЕЛАРУСЬ','РЭСПУБЛІКІ БЕЛАРУСЬ'], 'BGR':['БЪЛГАРСКА НАРОДНА БАНКА','БЪЛГАРИЯ'],
 'SRB':['НАРОДНА БАНКА СРБИЈЕ','СРБИЈА'], 'MKD':['НАРОДНА БАНКА НА РЕПУБЛИКА','МАКЕДОНИЈА','ДЕНАРИ'],
 'BIH':['ЦЕНТРАЛНА БАНКА БОСНЕ','БОСНЕ И ХЕРЦЕГОВИНЕ'], 'MNG':['МОНГОЛБАНК','МОНГОЛ БАНК','ТӨГРӨГ'],
 'KAZ':['ҚАЗАҚСТАН','ҰЛТТЫҚ БАНКІ','ТЕҢГЕ'], 'KGZ':['КЫРГЫЗ БАНКЫ','КЫРГЫЗСТАН'], 'TJK':['БОНКИ МИЛЛИИ','ТОҶИКИСТОН','СОМОНӢ'],
 'TKM':['TÜRKMENISTANYŇ MERKEZI BANKY'], 'UZB':["O'ZBEKISTON",'ЎЗБЕКИСТОН'], 'AZE':['AZƏRBAYCAN'],
 'TRF':[],
 'GRC':['ΤΡΑΠΕΖΑ ΤΗΣ ΕΛΛΑΔΟΣ','ΕΛΛΑΣ','ΔΡΑΧΜΑΙ','ΔΡΑΧΜΕΣ'], 'CYP':['ΚΥΠΡΙΑΚΗ ΔΗΜΟΚΡΑΤΙΑ','ΚΕΝΤΡΙΚΗ ΤΡΑΠΕΖΑ ΤΗΣ ΚΥΠΡΟΥ'],
 'ISR':['בנק ישראל','ישראל','שקלים'],
 'CHN':['中国人民银行','中國人民銀行','人民币','中华人民共和国'], 'TWN':['中華民國','臺灣銀行','台灣銀行','中央銀行'],
 'HKG':['香港','滙豐銀行','渣打銀行','中國銀行香港'], 'MAC':['澳門','大西洋銀行','澳門幣'],
 'JPN':['日本銀行','日本銀行券','日本国'], 'KOR':['한국은행','대한민국'], 'PRK':['조선중앙은행','조선민주주의인민공화국'],
 'THA':['ธนาคารแห่งประเทศไทย','รัฐบาลไทย','บาท','ประเทศไทย'], 'LAO':['ທະນາຄານແຫ່ງ','ລາວ','ກີບ'],
 'KHM':['ធនាគារជាតិនៃកម្ពុជា','កម្ពុជា','រៀល'], 'MMR':['မြန်မာ','ဗဟိုဘဏ်','ကျပ်'],
 'IND':['भारतीय रिज़र्व बैंक','भारतीय रिजर्व बैंक','रुपये','रुपए','भारत'], 'NPL':['नेपाल राष्ट्र बैंक','नेपाल','रुपैयाँ'],
 'BGD':['বাংলাদেশ ব্যাংক','বাংলাদেশ','টাকা'], 'LKA':['ශ්‍රී ලංකා මහ බැංකුව','ශ්‍රී ලංකා','ரூபாய்','இலங்கை'],
 'PAK':['اسٹیٹ بینک آف پاکستان','پاکستان'], 'AFG':['د افغانستان بانک','افغانستان'],
 'IRN':['بانک مرکزی','جمهوری اسلامی ایران','ایران'], 'IRQ':['البنك المركزي العراقي','العراق'],
 'SAU':['مؤسسة النقد العربي السعودي','البنك المركزي السعودي','المملكة العربية السعودية'], 'EGY':['البنك المركزي المصري','مصر'],
 'JOR':['البنك المركزي الأردني','الأردن','الاردن'], 'LBN':['مصرف لبنان','لبنان'], 'SYR':['مصرف سورية المركزي','سورية','سوريا'],
 'LBY':['مصرف ليبيا المركزي','ليبيا'], 'YEM':['البنك المركزي اليمني','اليمن'], 'OMN':['البنك المركزي العماني','عمان'],
 'ARE':['مصرف الإمارات العربية المتحدة المركزي','الإمارات العربية المتحدة'], 'QAT':['مصرف قطر المركزي','قطر'],
 'KWT':['بنك الكويت المركزي','الكويت'], 'BHR':['مصرف البحرين المركزي','البحرين'], 'SDN':['بنك السودان المركزي','السودان'],
 'SSD':['BANK OF SOUTH SUDAN'], 'TUN':['البنك المركزي التونسي','تونس'], 'DZA':['بنك الجزائر','الجزائر'], 'MAR':['بنك المغرب','المغرب'],
 'MRT':['البنك المركزي الموريتاني','موريتانيا'], 'SOM':['BANKIGA DHEXE','الصومال'], 'PSE':['فلسطين'],
 'GEO':['საქართველოს ეროვნული ბანკი','საქართველო','ლარი'], 'ARM':['ՀԱՅԱՍՏԱՆԻ','ԿԵՆՏՐՈՆԱԿԱՆ ԲԱՆԿ','ԴՐԱՄ'],
 'ETH':['የኢትዮጵያ ብሔራዊ ባንክ','ኢትዮጵያ'], 'ERI':['ባንክ ኤርትራ','ኤርትራ','ናቕፋ'],
 'MDV':['MALDIVES MONETARY AUTHORITY'], 'BTN':['ROYAL MONETARY AUTHORITY OF BHUTAN'],
}
FORMER_NATIVE = {'SUN':['ГОСУДАРСТВЕННЫЙ БАНК СССР','БИЛЕТ ГОСУДАРСТВЕННОГО БАНКА','СССР'], 'YUG':['НАРОДНА БАНКА ЈУГОСЛАВИЈЕ','ЈУГОСЛАВИЈА'],
 'RUE':['ГОСУДАРСТВЕННЫЙ КРЕДИТНЫЙ БИЛЕТ'], 'VDR':['VIỆT NAM CỘNG HÒA'], 'MAN':['滿洲中央銀行','滿洲國'], 'OTT':['دولت عليه عثمانيه']}
for k, v in NATIVE.items():
    KW.setdefault(k, []).extend(v)

# Banques centrales communes : les mots-clés de l'union pointent vers ses membres
UNION_KW = {
 'XOF': ["BANQUE CENTRALE DES ETATS DE L'AFRIQUE DE L'OUEST", 'BCEAO'],
 'XAF': ["BANQUE DES ETATS DE L'AFRIQUE CENTRALE", 'BEAC'],
 'XCD': ['EASTERN CARIBBEAN CENTRAL BANK','EAST CARIBBEAN'],
 'EUR': ['BCE ECB EZB','EURO','ΕΥΡΩ'],
}

CONT = {'AF':'Afrique','NA':'Amérique du Nord','SA':'Amérique du Sud','AS':'Asie','EU':'Europe','OC':'Océanie'}
CONT_FIX = {'TLS':'AS','XKX':'EU','ESH':'AF','VAT':'EU','SXM':'NA','CUW':'NA','ABW':'NA','CYP':'EU','TUR':'AS','RUS':'EU','ARM':'AS','GEO':'AS','AZE':'AS','KAZ':'AS'}

def strip(s):
    # majuscules ; accents latins/grecs/cyrilliques retirés, signes des écritures indiennes/thaï conservés
    out = []
    for ch in s:
        d = unicodedata.normalize('NFD', ch)
        base = d[0]
        if ord(base) < 0x0530 and len(d) > 1:
            ch = ''.join(c for c in d if unicodedata.category(c) != 'Mn')
            ch = unicodedata.normalize('NFC', ch)
        out.append(ch)
    return ''.join(out).upper()

def cur_name(code):
    try: return get_currency_name(code, locale='fr')
    except Exception: return code

def build(iso3):
    e = {'id': iso3}
    if iso3 in CUSTOM:
        c = CUSTOM[iso3]; iso2 = c['iso2']
        e.update(iso2=iso2, nom=c['fr'], en=c['en'], cont=c['cont'])
    else:
        pc = pycountry.countries.get(alpha_3=iso3); iso2 = pc.alpha_2
        e.update(iso2=iso2, nom=fr.territories.get(iso2, pc.name), en=en.territories.get(iso2, pc.name))
        try: e['cont'] = pcc.country_alpha2_to_continent_code(iso2)
        except Exception: e['cont'] = 'EU'
    e['nom'] = {'PSE':'Palestine','HKG':'Hong Kong','MAC':'Macao','VAT':'Vatican','FSM':'Micronésie','MMR':'Myanmar (Birmanie)','CZE':'Tchéquie','GBR':'Royaume-Uni'}.get(iso3, e['nom'])
    e['cont'] = CONT_FIX.get(iso3, e['cont'])
    if e['cont'] == 'AN': e['cont'] = 'OC'
    # devises
    if iso3 in CUSTOM and 'cur' in CUSTOM[iso3]:
        cur = CUSTOM[iso3]['cur']; hist = []
        names = CUSTOM[iso3]['curfr']
    else:
        cur = [x for x in get_territory_currencies(iso2, tender=True)] if iso2 else []
        hist = [x for x in get_territory_currencies(iso2, start_date=datetime.date(1900,1,1), end_date=TODAY, tender=True)] if iso2 else []
        names = {}
    if iso3 == 'BGR': cur = ['EUR']; hist = hist + ['EUR']
    if iso3 == 'ZWE': cur = ['ZWG']
    hist = [h for h in hist if h not in cur]
    e['devises'] = [{'code': c, 'nom': names.get(c) or cur_name(c)} for c in cur]
    e['anciennes'] = [{'code': c, 'nom': cur_name(c)} for c in hist]
    # catégorie
    e['cat'] = 'onu' if iso3 in UN else 'obs' if iso3 in OBS else 'partiel' if iso3 in PARTIAL else 'terr' if iso3 in TERR_ISSUERS else 'dep'
    if iso3 in NO_OWN: e['sansBillet'] = NO_OWN[iso3]
    for u, d in UNIONS.items():
        if iso3 in d['membres']: e['union'] = u
    # mots-clés OCR : noms dans plusieurs langues
    kws = {strip(e['nom']), strip(e['en'])}
    if iso2:
        langs = set(get_official_languages(iso2, de_facto=True)) | {'es','pt','de','it'}
        for lg in langs:
            try:
                n = Locale.parse(lg).territories.get(iso2)
                if n: kws.add(strip(n))
            except Exception: pass
    kws |= {strip(k) for k in KW.get(iso3, [])}
    kws |= {strip(k) for k in CUSTOM.get(iso3, {}).get('kw', [])}
    import re as _re
    e['kw'] = sorted(k for k in kws if len(k) >= 4 or (len(k) >= 2 and _re.search(r'[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]', k)))
    if iso3 in POINTS: e['pt'] = POINTS[iso3]
    return e

# entités : toutes celles de la carte + les custom
topo = json.load(open('node_modules/world-atlas/countries-50m.json'))
geoms = topo['objects']['countries']['geometries']
FIX_ID = {'Kosovo':'XKX','Somaliland':'SOL','N. Cyprus':'CYP','Siachen Glacier':'IND','Indian Ocean Ter.':'AUS',
          'Ashmore and Cartier Is.':'AUS'}
keep = []
ids = set()
for g in geoms:
    name = g['properties']['name']
    if name == 'Antarctica': continue
    if name in FIX_ID: iso3 = FIX_ID[name]
    else:
        pc = pycountry.countries.get(numeric=g['id'])
        iso3 = pc.alpha_3
    if iso3 == 'ALA': iso3 = 'FIN'
    g['id'] = iso3; g.pop('properties', None)
    keep.append(g); ids.add(iso3)
topo['objects']['countries']['geometries'] = keep
all_ids = sorted(ids | UN | OBS | PARTIAL | TERR_ISSUERS | set(CUSTOM))
entities = [build(i) for i in all_ids]
missing_map = [e['id'] for e in entities if e['id'] not in ids and 'pt' not in e]
print('sans géométrie ni point :', missing_map)

# Entités disparues / anciens noms. renomme=True -> même État, compte toujours pour le successeur
FORMER = [
 ('SUN','URSS','1922-1991','RUS UKR BLR UZB KAZ GEO AZE LTU MDA LVA KGZ TJK ARM TKM EST',False,['CCCP','СССР','ГОСУДАРСТВЕННЫЙ БАНК','USSR']),
 ('RUE','Empire russe','1721-1917','RUS UKR BLR FIN POL LTU LVA EST MDA GEO ARM AZE',False,['ГОСУДАРСТВЕННЫЙ КРЕДИТНЫЙ БИЛЕТ']),
 ('YUG','Yougoslavie','1918-2003','SRB HRV SVN BIH MKD MNE XKX',False,['JUGOSLAVIJA','JUGOSLAVIJE','ЈУГОСЛАВИЈ']),
 ('SCG','Serbie-et-Monténégro','2003-2006','SRB MNE XKX',False,[]),
 ('CSK','Tchécoslovaquie','1918-1992','CZE SVK',False,['CESKOSLOVENSK','STATNI BANKA CESKOSLOVENSKA']),
 ('DDR','RDA (Allemagne de l\'Est)','1949-1990','DEU',False,['DEUTSCHE NOTENBANK','STAATSBANK DER DDR','MARK DER DDR']),
 ('AUH','Autriche-Hongrie','1867-1918','AUT HUN CZE SVK SVN HRV BIH POL UKR ROU',False,['OESTERREICHISCH-UNGARISCHE BANK']),
 ('OTT','Empire ottoman','1299-1922','TUR SYR IRQ LBN JOR ISR PSE',False,[]),
 ('SAA','Sarre','1947-1959','DEU',False,['SAAR']),
 ('DAN','Ville libre de Dantzig','1920-1939','POL',False,['DANZIG']),
 ('MAN','Mandchoukouo','1932-1945','CHN',False,[]),
 ('NFL','Terre-Neuve','1907-1949','CAN',False,['NEWFOUNDLAND']),
 ('ZAR','Zaïre','1971-1997','COD',True,['ZAIRE','BANQUE DU ZAIRE']),
 ('CGB','Congo belge','1908-1960','COD',False,['CONGO BELGE','BELGISCH CONGO']),
 ('KAT','Katanga','1960-1963','COD',False,['KATANGA']),
 ('BIA','Biafra','1967-1970','NGA',False,['BIAFRA']),
 ('RHO','Rhodésie','1965-1979','ZWE',False,['RHODESIA','RESERVE BANK OF RHODESIA']),
 ('RNY','Fédération de Rhodésie et du Nyassaland','1953-1963','ZWE ZMB MWI',False,['RHODESIA AND NYASALAND']),
 ('YMD','Yémen du Sud','1967-1990','YEM',False,['SOUTH ARABIA','PEOPLE\'S DEMOCRATIC REPUBLIC OF YEMEN']),
 ('YAR','Yémen du Nord','1962-1990','YEM',False,['YEMEN ARAB REPUBLIC']),
 ('FAS','Arabie du Sud','1962-1967','YEM',False,['SOUTH ARABIAN CURRENCY']),
 ('VDR','Sud-Vietnam','1955-1975','VNM',False,['NGAN-HANG QUOC-GIA VIET-NAM','VIET NAM CONG HOA']),
 ('IDC','Indochine française','1887-1954','VNM LAO KHM',False,["BANQUE DE L'INDOCHINE",'INDOCHINE']),
 ('AOF','Afrique-Occidentale française','1895-1958','SEN MLI MRT GIN CIV BFA NER BEN',False,["AFRIQUE OCCIDENTALE FRANCAISE"]),
 ('AEF','Afrique-Équatoriale française','1910-1958','GAB COG CAF TCD',False,['AFRIQUE EQUATORIALE FRANCAISE']),
 ('ANT','Antilles néerlandaises','1954-2010','CUW SXM',False,['NEDERLANDSE ANTILLEN']),
 ('EAF','Afrique-Orientale britannique','1919-1966','KEN UGA TZA',False,['EAST AFRICAN CURRENCY BOARD']),
 ('BWA_','Afrique-Occidentale britannique','1912-1965','NGA GHA SLE GMB',False,['WEST AFRICAN CURRENCY BOARD']),
 ('MAL','Malaya et Bornéo britannique','1946-1967','MYS SGP BRN',False,['MALAYA AND BRITISH BORNEO']),
 ('STS','Établissements des détroits','1826-1946','MYS SGP',False,['STRAITS SETTLEMENTS']),
 ('ZAN','Zanzibar','1963-1964','TZA',False,['ZANZIBAR']),
 ('PAL','Palestine mandataire','1920-1948','ISR PSE',False,['PALESTINE CURRENCY BOARD']),
 ('CEY','Ceylan (ancien nom)','1948-1972','LKA',True,['CEYLON']),
 ('BUR','Birmanie (ancien nom)','1948-1989','MMR',True,['UNION BANK OF BURMA','BURMA']),
 ('DAH','Dahomey (ancien nom)','1960-1975','BEN',True,['DAHOMEY']),
 ('HVO','Haute-Volta (ancien nom)','1960-1984','BFA',True,['HAUTE-VOLTA']),
 ('SIA','Siam (ancien nom)','-1939','THA',True,['SIAM']),
 ('PER','Perse (ancien nom)','-1935','IRN',True,['PERSIA','IMPERIAL BANK OF PERSIA']),
 ('GCO','Gold Coast','1821-1957','GHA',False,['GOLD COAST']),
 ('TSL','Tchécoslovaquie / Bohême-Moravie','1939-1945','CZE',False,['BÖHMEN UND MÄHREN']),
]
former = [dict(id=f[0], nom=f[1], periode=f[2], successeurs=f[3].split(), renomme=f[4], kw=[strip(k) for k in f[5] + FORMER_NATIVE.get(f[0], [])]) for f in FORMER]
unions = {k: dict(nom=v['nom'], membres=v['membres'], kw=[strip(x) for x in UNION_KW.get(k, [])]) for k, v in UNIONS.items()}

data = dict(genere=str(TODAY), continents=CONT, pays=entities, disparus=former, unions=unions)
with open(OUT + '/js/data.js', 'w') as f:
    f.write('// Généré par scripts/gen_data.py — référentiel des pays et émetteurs de billets\n')
    f.write('export const REF = ' + json.dumps(data, ensure_ascii=False, separators=(',', ':')) + ';\n')
with open(OUT + '/data/world.json', 'w') as f:
    json.dump(topo, f, separators=(',', ':'))
from collections import Counter
print(Counter(e['cat'] for e in entities), len(entities))
