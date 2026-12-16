import { fileExists } from '../lib/core.mjs';

// Модельный ряд марки зависит от рынка поставки.
const lineups = {
  japan: {
    toyota: 'Toyota Corolla Touring, Prius, Yaris Cross и Alphard у Токийского залива',
    lexus: 'Lexus ES, NX, RX и LX у Токийского залива',
    honda: 'Honda N-BOX, Fit, Step WGN и Vezel у озера Кавагути',
    nissan: 'Nissan Note, Serena и X-Trail у Токийского залива',
    mazda: 'Mazda2, CX-5 и CX-30 в Токио',
    subaru: 'Subaru XV, Forester и Levorg в Токио',
    suzuki: 'Suzuki Swift, Jimny и Solio в Токио',
    mitsubishi: 'Mitsubishi Delica D:5, Outlander PHEV и eK X EV в Токио',
    daihatsu: 'Daihatsu Tanto, Rocky и Copen Cero в Токио',
  },
  korea: {
    hyundai: 'Hyundai Avante, Grandeur и Santa Fe у реки Хан в Сеуле',
    kia: 'Kia K5, Sorento и Carnival в Сеуле',
    genesis: 'Genesis G70, G80 и GV80 в Сеуле',
    bmw: 'BMW X1, 5 серии и X5 в Сеуле',
    'mercedes-benz': 'Mercedes-Benz C-Класса, E-Класса и GLC в Сеуле',
    'kg-mobility': 'KG Mobility Tivoli, Torres и Rexton в Сеуле',
    chevrolet: 'Chevrolet Spark, Trailblazer и Malibu в Сеуле',
    'renault-korea': 'Renault Samsung SM6, QM6 и XM3 в Сеуле',
    renault: 'Renault Captur, Clio и Zoe в Сеуле',
    ssangyong: 'SsangYong Tivoli, Korando и Rexton в Сеуле',
    mini: 'MINI Clubman, Cooper и Countryman в Сеуле',
    volkswagen: 'Volkswagen Golf, Tiguan и Arteon в Сеуле',
    audi: 'Audi A4, A6 и Q5 в Сеуле',
  },
  china: {
    'li-auto': 'Li Auto L6, L9 и L7 на набережной Шанхая',
    chery: 'Chery Arrizo 8, Tiggo 8 PLUS и Tiggo 7 в Шанхае',
    geely: 'Geely Binyue, Monjaro и Vision X6 в Шанхае',
    changan: 'Changan CS55 PLUS, UNI-K и CS75 PLUS в Шанхае',
    haval: 'Haval Chitu, H6 и Kugou в Шанхае',
    byd: 'BYD Dolphin, Han EV и Song PLUS в Шанхае',
    zeekr: 'Zeekr 001, 7X и 009 в Шанхае',
    voyah: 'Voyah Passion, Free и Dream в Шанхае',
    tank: 'Tank 300, 500 и 400 в Шанхае',
    toyota: 'Китайские Toyota Corolla, Camry и Highlander в Шанхае',
    honda: 'Китайские Honda Crider, Civic и CR-V в Шанхае',
    volkswagen: 'Volkswagen Lavida, Sagitar и Tiguan L в Шанхае',
    audi: 'Audi Q2L, A4L и Q5L в Шанхае',
    mazda: 'Mazda3 Axela, CX-4 и CX-5 в Шанхае',
    hongqi: 'Hongqi H5, H9 и HS5 в Шанхае',
    jetta: 'Jetta VA3, VS5 и VS7 в Шанхае',
    chevrolet: 'Chevrolet Monza, Menlo и Equinox в Шанхае',
    kia: 'Kia KX3, K3 и Sportage Ace в Шанхае',
    hyundai: 'Hyundai ix25, Sonata и Mufasa в Шанхае',
    nissan: 'Nissan Qashqai, X-Trail и Sylphy в Шанхае',
    skoda: 'Škoda Octavia Pro, Karoq и Kodiaq в Шанхае',
    'mercedes-benz': 'Китайские Mercedes-Benz A 180 L, E 300 L и GLC L в Шанхае',
  },
  neutral: {
    bentley: 'Bentley Continental GT, Flying Spur и Bentayga на городской террасе',
  },
};

// Для части подборок все три машины общей обложки входят и в подборку страны.
const selectionLineups = {
  hub: 'Kia K5, Geely Monjaro и Toyota Alphard во Владивостоке',
  'do-160-ls': 'Toyota Corolla Touring, Suzuki Jimny и Honda Freed',
  'prohodnye-avto': 'Honda Freed, Mitsubishi Outlander PHEV и Toyota Corolla Touring',
  'prohodnye-avto-korea': 'Kia K5, Hyundai Palisade и Kia Carnival',
  'prohodnye-avto-china': 'Toyota Camry, Chery Tiggo 8 Plus и Audi Q5L',
  'do-1-5-mln': 'Honda Fit, Nissan Note и Daihatsu Tanto',
  'do-2-mln': 'Toyota Aqua, Toyota Yaris Cross и Nissan Serena',
  'do-3-mln': 'Kia Seltos, Mitsubishi Outlander PHEV и Changan CS75 Plus',
  'do-3-mln-japan': 'Honda Vezel, Mitsubishi Outlander PHEV и Toyota Corolla Touring',
  'do-3-mln-china': 'BYD Song Plus, Changan CS75 Plus и Haval H6',
  krossovery: 'Toyota RAV4, Kia Sorento и Geely Monjaro у Золотого моста',
  'krossovery-japan': 'Toyota RAV4, Mazda CX-5 и Subaru Forester',
  'krossovery-korea': 'Kia Sportage, Genesis GV80 и Hyundai Tucson',
  'krossovery-china': 'Changan UNI-K, Geely Monjaro и Li Auto L6',
  miniveny: 'Honda Stepwgn, Toyota Alphard и Nissan Serena',
  sedany: 'Hyundai Sonata, Genesis G80 и Kia K5',
  'sedany-china': 'Audi A4L, Hongqi H5 и Toyota Camry',
  gibridy: 'Nissan Note, Toyota Prius и Honda Vezel',
  'gibridy-china': 'Li Auto L6, Voyah Free и Li Auto L7',
  elektromobili: 'Nissan Leaf, Zeekr 001 и BYD Han',
  'dizelnye-korea': 'Kia Carnival, Hyundai Palisade и Kia Sorento',
  'polnyj-privod': 'Subaru Forester, Toyota Land Cruiser Prado и Suzuki Jimny',
  'polnyj-privod-korea': 'BMW X5, Kia Mohave и Hyundai Palisade',
  'polnyj-privod-china': 'Audi Q5L, Tank 300 и Tank 500',
  'novye-avto': 'Kia Sorento, Hyundai Santa Fe и Genesis GV70',
  'novye-avto-japan': 'Suzuki Jimny, Toyota Prius и Toyota Alphard',
  'novye-avto-china': 'Hongqi H5, Zeekr 7X и Changan CS75 Plus',
};

function coverPair(prefix, title) {
  const wide = prefix + 'landscape.webp';
  const tall = prefix + 'portrait.webp';
  if (!fileExists('assets/' + wide) || !fileExists('assets/' + tall)) return null;
  return { wide, tall, title };
}

export function brandPhoto(brand, country) {
  const market = Object.hasOwn(lineups[country] || {}, brand) ? country : 'neutral';
  if (!Object.hasOwn(lineups[market], brand)) return null;
  return coverPair('img/catalog-brands/' + brand + '-' + market + '-', lineups[market][brand]);
}

export function modelPhoto(modelUrl, title) {
  return coverPair('img/catalog-models' + modelUrl, title);
}

export function selectionPhoto(slug, country) {
  const marketKey = `${slug}-${country}`;
  const key = country && Object.hasOwn(selectionLineups, marketKey) ? marketKey : slug;
  if (!Object.hasOwn(selectionLineups, key)) return null;
  const cover = coverPair('img/catalog-selections/' + key + '/', selectionLineups[key]);
  return cover && { ...cover, selection: true };
}
