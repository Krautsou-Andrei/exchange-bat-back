export type ThaiNameProfile = {
  thaiId: string;
  nameTh: string;
  nameEn: string;
  gender: "M" | "F";
  birthDate: string;
  phone: string;
  address: string;
};

type ThaiAddressRegion = {
  province: string;
  district: string;
  subdistrict: string;
  postcode: string;
  areaCode: string;
  roads: string[];
  soi?: string[];
};

const MALE_NAMES = [
  ["สมชาย", "Somchai"],
  ["ชัยวัฒน์", "Chaiwat"],
  ["กิตติพงษ์", "Kittipong"],
  ["ธนากร", "Thanakorn"],
  ["วรพล", "Worapol"],
  ["ภาคิน", "Phakin"],
  ["ณัฐพล", "Nattapol"],
  ["ศุภชัย", "Supachai"],
  ["อนันต์", "Anan"],
  ["ปกรณ์", "Pakorn"],
];

const FEMALE_NAMES = [
  ["สมหญิง", "Somying"],
  ["สุภาวดี", "Supawadee"],
  ["กัญญา", "Kanya"],
  ["ปรียา", "Preeya"],
  ["วราภรณ์", "Waraporn"],
  ["นภัสสร", "Napatsorn"],
  ["จิราพร", "Jiraporn"],
  ["อรทัย", "Orathai"],
  ["พิมพ์ชนก", "Pimchanok"],
  ["ชุติมา", "Chutima"],
];

const SURNAMES = [
  ["สุขใจ", "Sukjai"],
  ["ศรีสุข", "Srisuk"],
  ["ทองดี", "Thongdee"],
  ["บุญมา", "Boonma"],
  ["อินทร์แก้ว", "Inkaew"],
  ["วงศ์สวัสดิ์", "Wongsawat"],
  ["จันทร์เพ็ญ", "Chanpen"],
  ["แก้วมณี", "Kaewmanee"],
  ["มีชัย", "Meechai"],
  ["รุ่งเรือง", "Rungrueang"],
];

const THAI_ADDRESS_REGIONS: ThaiAddressRegion[] = [
  {
    province: "Bangkok",
    district: "Khlong Toei",
    subdistrict: "Khlong Toei",
    postcode: "10110",
    areaCode: "02",
    roads: ["Sukhumvit Rd.", "Rama IV Rd.", "Ratchadaphisek Rd."],
    soi: ["Soi Sukhumvit 16", "Soi Sukhumvit 22", "Soi Phai Singto"],
  },
  {
    province: "Nonthaburi",
    district: "Pak Kret",
    subdistrict: "Bang Phut",
    postcode: "11120",
    areaCode: "02",
    roads: ["Chaeng Watthana Rd.", "Tiwanon Rd.", "Bond Street Rd."],
  },
  {
    province: "Ayutthaya",
    district: "Phra Nakhon Si Ayutthaya",
    subdistrict: "Pratu Chai",
    postcode: "13000",
    areaCode: "035",
    roads: ["Rojana Rd.", "U Thong Rd.", "Pa Thon Rd."],
  },
  {
    province: "Chonburi",
    district: "Si Racha",
    subdistrict: "Si Racha",
    postcode: "20110",
    areaCode: "038",
    roads: ["Sukhumvit Rd.", "Jerm Jom Phon Rd.", "Si Racha-Nong Kho Rd."],
  },
  {
    province: "Rayong",
    district: "Mueang Rayong",
    subdistrict: "Tha Pradu",
    postcode: "21000",
    areaCode: "038",
    roads: ["Sukhumvit Rd.", "Taksin Maharat Rd.", "Rat Bamrung Rd."],
  },
  {
    province: "Khon Kaen",
    district: "Mueang Khon Kaen",
    subdistrict: "Nai Mueang",
    postcode: "40000",
    areaCode: "043",
    roads: ["Mittraphap Rd.", "Klang Mueang Rd.", "Srichan Rd."],
  },
  {
    province: "Nakhon Ratchasima",
    district: "Mueang Nakhon Ratchasima",
    subdistrict: "Nai Mueang",
    postcode: "30000",
    areaCode: "044",
    roads: ["Mittraphap Rd.", "Chomphon Rd.", "Ratchadamnoen Rd."],
  },
  {
    province: "Udon Thani",
    district: "Mueang Udon Thani",
    subdistrict: "Mak Khaeng",
    postcode: "41000",
    areaCode: "042",
    roads: ["Pho Si Rd.", "Mak Khaeng Rd.", "Prajak Sillapakhom Rd."],
  },
  {
    province: "Chiang Mai",
    district: "Mueang Chiang Mai",
    subdistrict: "Suthep",
    postcode: "50200",
    areaCode: "053",
    roads: ["Huay Kaew Rd.", "Nimmanhaemin Rd.", "Suthep Rd."],
  },
  {
    province: "Phitsanulok",
    district: "Mueang Phitsanulok",
    subdistrict: "Nai Mueang",
    postcode: "65000",
    areaCode: "055",
    roads: ["Borom Trailokkanat Rd.", "Phra Ong Dam Rd.", "Wang Chan Rd."],
  },
  {
    province: "Phuket",
    district: "Mueang Phuket",
    subdistrict: "Talat Yai",
    postcode: "83000",
    areaCode: "076",
    roads: ["Dibuk Rd.", "Yaowarat Rd.", "Thepkrasattri Rd."],
  },
  {
    province: "Surat Thani",
    district: "Mueang Surat Thani",
    subdistrict: "Talat",
    postcode: "84000",
    areaCode: "077",
    roads: ["Talad Mai Rd.", "Don Nok Rd.", "Si Wichai Rd."],
  },
  {
    province: "Songkhla",
    district: "Hat Yai",
    subdistrict: "Hat Yai",
    postcode: "90110",
    areaCode: "074",
    roads: ["Nipat Uthit 1 Rd.", "Phetkasem Rd.", "Thammanoonvithi Rd."],
  },
  {
    province: "Krabi",
    district: "Mueang Krabi",
    subdistrict: "Pak Nam",
    postcode: "81000",
    areaCode: "075",
    roads: ["Maharaj Rd.", "Utarakit Rd.", "Chao Fah Rd."],
  },
];

export class ThaiNameGenerator {
  generate(count: number): ThaiNameProfile[] {
    return Array.from({ length: count }, () => this.profile());
  }

  toExcelBuffer(rows: ThaiNameProfile[]) {
    const body = rows
      .map(
        (row) => `<tr>
<td style="mso-number-format:'\\@'">${this.escape(row.thaiId)}</td>
<td>${this.escape(row.nameTh)}</td>
<td>${this.escape(row.nameEn)}</td>
<td>${this.escape(row.gender)}</td>
<td>${this.escape(row.birthDate)}</td>
<td style="mso-number-format:'\\@'">${this.escape(row.phone)}</td>
<td>${this.escape(row.address)}</td>
</tr>`,
      )
      .join("");
    const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    table { border-collapse: collapse; }
    th, td { border: 1px solid #999; padding: 6px; }
    th { background: #e8eef7; font-weight: bold; }
  </style>
</head>
<body>
  <table>
    <thead>
      <tr>
        <th>Thai ID</th>
        <th>Имя TH</th>
        <th>Имя EN</th>
        <th>Пол</th>
        <th>Дата рождения</th>
        <th>Телефон</th>
        <th>Адрес</th>
      </tr>
    </thead>
    <tbody>${body}</tbody>
  </table>
</body>
</html>`;

    return Buffer.from(html, "utf8");
  }

  private profile(): ThaiNameProfile {
    const gender = Math.random() < 0.5 ? "M" : "F";
    const names = gender === "M" ? MALE_NAMES : FEMALE_NAMES;
    const [firstTh, firstEn] = this.pick(names);
    const [lastTh, lastEn] = this.pick(SURNAMES);
    const region = this.pick(THAI_ADDRESS_REGIONS);

    return {
      thaiId: this.thaiId(),
      nameTh: `${firstTh} ${lastTh}`,
      nameEn: `${firstEn} ${lastEn}`,
      gender,
      birthDate: this.birthDate(),
      phone: this.phone(region),
      address: this.address(region),
    };
  }

  private thaiId() {
    const digits = Array.from({ length: 12 }, (_, index) =>
      index === 0 ? this.randomInt(1, 8) : this.randomInt(0, 9),
    );
    const sum = digits.reduce((acc, digit, index) => {
      return acc + digit * (13 - index);
    }, 0);
    const checkDigit = (11 - (sum % 11)) % 10;

    return [...digits, checkDigit].join("");
  }

  private birthDate() {
    const start = new Date("1965-01-01").getTime();
    const end = new Date("2006-12-31").getTime();
    const date = new Date(this.randomInt(start, end));
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");

    return `${year}-${month}-${day}`;
  }

  private phone(region: ThaiAddressRegion) {
    if (region.areaCode === "02") {
      return `${region.areaCode}-${this.randomDigits(3)}-${this.randomDigits(
        4,
      )}`;
    }

    return `${region.areaCode}-${this.randomDigits(3)}-${this.randomDigits(3)}`;
  }

  private address(region: ThaiAddressRegion) {
    const parts = [
      this.houseNumber(),
      `Moo ${this.randomInt(1, 12)}`,
      region.soi?.length && Math.random() < 0.45
        ? this.pick(region.soi)
        : undefined,
      this.pick(region.roads),
      region.subdistrict,
      region.district,
      region.province,
      region.postcode,
    ].filter(Boolean);

    return parts.join(", ");
  }

  private houseNumber() {
    return Math.random() < 0.55
      ? `${this.randomInt(1, 299)}/${this.randomInt(1, 99)}`
      : String(this.randomInt(1, 399));
  }

  private randomDigits(length: number) {
    return Array.from({ length }, () => this.randomInt(0, 9)).join("");
  }

  private pick<T>(items: T[]): T {
    return items[this.randomInt(0, items.length - 1)];
  }

  private randomInt(min: number, max: number) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
  }

  private escape(value: string) {
    return value
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
}
