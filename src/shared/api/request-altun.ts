import axios, { AxiosResponse } from "axios";
import { generateApiHeadersCommon } from "./generate-headers";

export const requestAltun = async <T>(
  url: string,
  method: "GET" | "POST" | "DELETE" | "PUT" | "PATCH" = "GET",
  data?: string,
): Promise<AxiosResponse<T, any, {}>> => {
  const headers = {
    ...generateApiHeadersCommon(url, data ? data : ""),
    "Content-Type": "application/json",
  };

  let response: AxiosResponse<T>;

  switch (method) {
    case "GET":
      response = await axios.get<T>(url, { headers });
      break;
    case "POST":
      response = await axios.post<T>(url, data, { headers });
      break;
    case "DELETE":
      response = await axios.delete<T>(url, { headers });
      break;
    case "PUT":
      response = await axios.put<T>(url, data, { headers });
      break;
    case "PATCH":
      response = await axios.patch<T>(url, data, { headers });
      break;
    default:
      throw new Error("Unsupported HTTP method");
  }

  return response;
};
