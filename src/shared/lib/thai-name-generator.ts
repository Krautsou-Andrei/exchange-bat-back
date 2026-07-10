export type ThaiNameProfile = {
  thaiId: string;
  nameTh: string;
  nameEn: string;
  gender: "M" | "F";
  birthDate: string;
  phone: string;
  address: string;
};

const MALE_NAMES = [
  ["สมชาย", "Somchai"],
  ["ชัยวัฒน์", "Chaiwat"],
  ["กิตติพงษ์", "Kittipong"],
  ["ธนกร", "Thanakorn"],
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

const PROVINCES = [
  "Bangkok",
  "Chiang Mai",
  "Phuket",
  "Chonburi",
  "Nonthaburi",
  "Pathum Thani",
  "Samut Prakan",
  "Khon Kaen",
  "Nakhon Ratchasima",
  "Surat Thani",
];

const DISTRICTS = [
  "Mueang",
  "Bang Kapi",
  "Lat Phrao",
  "Kathu",
  "Si Racha",
  "Pak Kret",
  "Hang Dong",
  "Bang Lamung",
  "Phra Pradaeng",
  "Ban Chang",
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

    return {
      thaiId: this.thaiId(),
      nameTh: `${firstTh} ${lastTh}`,
      nameEn: `${firstEn} ${lastEn}`,
      gender,
      birthDate: this.birthDate(),
      phone: this.phone(),
      address: this.address(),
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

  private phone() {
    const prefix = this.pick(["06", "08", "09"]);
    const rest = Array.from({ length: 8 }, () => this.randomInt(0, 9)).join("");

    return `${prefix}${rest}`;
  }

  private address() {
    return [
      `${this.randomInt(1, 299)}/${this.randomInt(1, 99)}`,
      `Moo ${this.randomInt(1, 12)}`,
      this.pick(DISTRICTS),
      this.pick(PROVINCES),
      String(this.randomInt(10100, 96220)),
    ].join(", ");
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
