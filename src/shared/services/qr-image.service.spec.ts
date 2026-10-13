import axios from "axios";

import { QrImageService } from "./qr-image.service";

describe("QrImageService", () => {
  const service = new QrImageService();

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("returns a provider image without changing its bytes", async () => {
    const png = Buffer.from("89504e470d0a1a0a00000000", "hex");
    jest.spyOn(axios, "get").mockResolvedValue({
      data: png,
      status: 200,
      headers: { "content-type": "image/png" },
    } as never);

    const image = await service.resolveImage("https://provider.example/qr");

    expect(image).toEqual({ buffer: png, contentType: "image/png" });
  });

  it("generates a PNG when the provider value is not an image", async () => {
    jest.spyOn(axios, "get").mockResolvedValue({
      data: "<html>payment page</html>",
      status: 200,
      headers: { "content-type": "text/html" },
    } as never);

    const image = await service.resolveImage("https://provider.example/pay");

    expect(image.contentType).toBe("image/png");
    expect(image.buffer.subarray(0, 4).toString("hex")).toBe("89504e47");
  });

  it("keeps raw provider QR URLs out of the external API presentation", () => {
    expect(service.toImageSrc("https://qr.example/image.png")).toBe(
      "https://qr.example/image.png",
    );
    expect(service.toImageSrc("https://payment.example/pay")).toContain(
      "https://api.qrserver.com/v1/create-qr-code/",
    );
  });
});
