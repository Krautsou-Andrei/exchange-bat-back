import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import {
  OnGatewayConnection,
  WebSocketGateway,
  WebSocketServer,
} from "@nestjs/websockets";
import { Server, Socket } from "socket.io";

import { PrismaService } from "src/prisma/prisma.service";

import {
  SUPPORT_CHAT_SOCKET,
  SUPPORT_CHAT_TEXT,
} from "./support-chat.constants";

type SupportChatSocket = Socket & {
  data: {
    userId?: string;
  };
};

@WebSocketGateway({
  namespace: SUPPORT_CHAT_SOCKET.NAMESPACE,
  cors: {
    origin: "*",
  },
})
export class SupportChatGateway implements OnGatewayConnection {
  @WebSocketServer()
  private readonly server!: Server;

  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  async handleConnection(client: SupportChatSocket) {
    try {
      const token = this.getToken(client);
      const payload = await this.jwtService.verifyAsync(token, {
        secret: this.configService.get<string>("JWT_SECRET"),
      });

      const user = await this.prisma.user.findUnique({
        where: { id: payload.id },
        select: { id: true },
      });

      if (!user) {
        throw new Error(SUPPORT_CHAT_TEXT.ERRORS.WS_UNAUTHORIZED);
      }

      client.data.userId = user.id;
      await client.join(getSupportChatUserRoom(user.id));
    } catch (error) {
      client.disconnect(true);
    }
  }

  emitSupportMessage(userId: string, message: unknown) {
    this.server
      .to(getSupportChatUserRoom(userId))
      .emit(SUPPORT_CHAT_SOCKET.EVENTS.MESSAGE, message);
  }

  private getToken(client: Socket) {
    const authToken = client.handshake.auth?.token;

    if (typeof authToken === "string" && authToken) {
      return authToken;
    }

    const authorization = client.handshake.headers.authorization;

    if (typeof authorization === "string") {
      return authorization.replace(/^Bearer\s+/i, "");
    }

    throw new Error(SUPPORT_CHAT_TEXT.ERRORS.WS_UNAUTHORIZED);
  }
}

const getSupportChatUserRoom = (userId: string) =>
  `${SUPPORT_CHAT_SOCKET.USER_ROOM_PREFIX}:${userId}`;
