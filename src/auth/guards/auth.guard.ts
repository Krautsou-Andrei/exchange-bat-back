import {
  CanActivate,
  ExecutionContext,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Reflector } from "@nestjs/core";
import { JwtService, TokenExpiredError } from "@nestjs/jwt";
import { Admin, ADMIN_ROLES, User } from "@prisma/client";

import { Request } from "express";

import { AdminService } from "src/admin/admin.service";
import { UserService } from "src/user/user.service";
import { IS_PUBLIC_ROUTE_KEY } from "../decorators/public-route.decorator";

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private reflector: Reflector,
    private jwtService: JwtService,
    private userService: UserService,
    private adminService: AdminService,
    private configService: ConfigService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const contextType: "http" | "telegraf" = context.getType();
    if (contextType === "telegraf") return true;

    const isPublic = this.reflector.getAllAndOverride<boolean>(
      IS_PUBLIC_ROUTE_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const token = this.extractTokenFromHeader(request);

    if (!token) {
      throw new UnauthorizedException();
    }

    let payload;
    try {
      payload = await this.jwtService.verifyAsync(token, {
        secret: this.configService.get<string>("JWT_SECRET"),
      });
    } catch (error) {
      if (error instanceof TokenExpiredError) {
        throw new UnauthorizedException("JWT token expired");
      }
      throw new UnauthorizedException("Invalid token");
    }

    let user: User | Omit<Admin, "password">;

    try {
      if (Object.values(ADMIN_ROLES).includes(payload.role)) {
        user = await this.adminService.getAdminById(payload.id);
      } else {
        user = await this.userService.getAuthUserById(payload.id);
      }
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw new UnauthorizedException("Token user was deleted");
      }

      throw error;
    }

    request["currentUser"] = user;
    request["role"] =
      "hasSuperAdminAccess" in user &&
      user.role === ADMIN_ROLES.ADMIN &&
      user.hasSuperAdminAccess
        ? ADMIN_ROLES.SUPER_ADMIN
        : user.role;

    return true;
  }

  private extractTokenFromHeader(request: Request): string | undefined {
    const [type, token] = request.headers.authorization?.split(" ") ?? [];
    return type === "Bearer" ? token : undefined;
  }
}
