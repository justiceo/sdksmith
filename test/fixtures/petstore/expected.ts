// AUTO-GENERATED FILE. DO NOT EDIT.

import * as z from "zod";

export const openApiMetadata = {
  externalDocs: {
    description: "Find out more about Swagger",
    url: "https://swagger.io",
  },
  info: {
    description: "This is a sample Pet Store Server based on the OpenAPI 3.0 specification.  You can find out more about\nSwagger at [https://swagger.io](https://swagger.io). In the third iteration of the pet store, we've switched to the design first approach!\nYou can now help us improve the API whether it's by making changes to the definition itself or to the code.\nThat way, with time, we can improve the API in general, and expose some of the new features in OAS3.\n\nSome useful links:\n- [The Pet Store repository](https://github.com/swagger-api/swagger-petstore)\n- [The source API definition for the Pet Store](https://github.com/swagger-api/swagger-petstore/blob/master/src/main/resources/openapi.yaml)",
    termsOfService: "https://swagger.io/terms/",
    title: "Swagger Petstore - OpenAPI 3.0",
    version: "1.0.27",
  },
  openapi: "3.0.4",
  servers: [
    {
      url: "https://petstore3.swagger.io/api/v3",
    },
  ],
  tags: [
    {
      description: "Everything about your Pets",
      externalDocs: {
        description: "Find out more",
        url: "https://swagger.io",
      },
      name: "pet",
    },
    {
      description: "Access to Petstore orders",
      externalDocs: {
        description: "Find out more about our store",
        url: "https://swagger.io",
      },
      name: "store",
    },
    {
      description: "Operations about user",
      name: "user",
    },
  ],
} as const;

export const ApiResponseSchema = /* @__PURE__ */ (() => (z.object({
  code: z.int32().optional(),
  message: z.string().optional(),
  type: z.string().optional(),
})))();
export type ApiResponse = z.infer<typeof ApiResponseSchema>;

export const CategorySchema = /* @__PURE__ */ (() => (z.object({
  id: z.int().optional(),
  name: z.string().optional(),
})))();
export type Category = z.infer<typeof CategorySchema>;

export const OrderSchema = /* @__PURE__ */ (() => (z.object({
  complete: z.boolean().optional(),
  id: z.int().optional(),
  petId: z.int().optional(),
  quantity: z.int32().optional(),
  shipDate: z.iso.datetime().optional(),
  status: z.enum(["placed", "approved", "delivered"]).describe("Order Status").optional(),
})))();
export type Order = z.infer<typeof OrderSchema>;

export const PetSchema = /* @__PURE__ */ (() => (z.object({
  category: CategorySchema.optional(),
  id: z.int().optional(),
  name: z.string(),
  photoUrls: z.array(z.string()),
  status: z.enum(["available", "pending", "sold"]).describe("pet status in the store").optional(),
  tags: z.array(z.lazy(() => TagSchema)).optional(),
})))();
export type Pet = z.infer<typeof PetSchema>;

export const TagSchema = /* @__PURE__ */ (() => (z.object({
  id: z.int().optional(),
  name: z.string().optional(),
})))();
export type Tag = z.infer<typeof TagSchema>;

export const UserSchema = /* @__PURE__ */ (() => (z.object({
  email: z.string().optional(),
  firstName: z.string().optional(),
  id: z.int().optional(),
  lastName: z.string().optional(),
  password: z.string().optional(),
  phone: z.string().optional(),
  userStatus: z.int32().describe("User Status").optional(),
  username: z.string().optional(),
})))();
export type User = z.infer<typeof UserSchema>;

export const PetRequestBody = /* @__PURE__ */ (() => (PetSchema.optional()))();

export const UserArrayRequestBody = /* @__PURE__ */ (() => (z.array(UserSchema).optional()))();

export const api_keySecurity = /* @__PURE__ */ (() => (z.object({ headers: z.object({ api_key: z.string() }) })))();

export const petstore_authSecurity = /* @__PURE__ */ (() => (z.object({ headers: z.object({ authorization: z.string().regex(new RegExp("^Bearer .+$")) }) })))();

export const updatePetOperation = {
  operationId: "updatePet",
  method: "put",
  path: "/pet",
  tags: ["pet"],
  security: [
    {
      petstore_auth: ["write:pets", "read:pets"],
    },
  ],
  request: {
    body: PetSchema,
  },
  responses: {
    "200": {
      description: "Successful operation",
      content: {
        "application/json": PetSchema,
      },
    },
    "400": {
      description: "Invalid ID supplied",
    },
    "404": {
      description: "Pet not found",
    },
    "422": {
      description: "Validation exception",
    },
    "default": {
      description: "Unexpected error",
    },
  },
  summary: "Update an existing pet.",
  description: "Update an existing pet by Id.",
} as const;
export type UpdatePetRequest = typeof updatePetOperation.request;
export type UpdatePetResponses = typeof updatePetOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type UpdatePetInput = NonNullable<z.output<typeof updatePetOperation.request.body>>;

export const addPetOperation = {
  operationId: "addPet",
  method: "post",
  path: "/pet",
  tags: ["pet"],
  security: [
    {
      petstore_auth: ["write:pets", "read:pets"],
    },
  ],
  request: {
    body: PetSchema,
  },
  responses: {
    "200": {
      description: "Successful operation",
      content: {
        "application/json": PetSchema,
      },
    },
    "400": {
      description: "Invalid input",
    },
    "422": {
      description: "Validation exception",
    },
    "default": {
      description: "Unexpected error",
    },
  },
  summary: "Add a new pet to the store.",
  description: "Add a new pet to the store.",
} as const;
export type AddPetRequest = typeof addPetOperation.request;
export type AddPetResponses = typeof addPetOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type AddPetInput = NonNullable<z.output<typeof addPetOperation.request.body>>;

export const findPetsByStatusOperation = /* @__PURE__ */ (() => ({
  operationId: "findPetsByStatus",
  method: "get",
  path: "/pet/findByStatus",
  tags: ["pet"],
  security: [
    {
      petstore_auth: ["write:pets", "read:pets"],
    },
  ],
  request: {
    query: z.object({
      status: z.enum(["available", "pending", "sold"]).default("available").describe("Status values that need to be considered for filter"),
    }),
    serialization: [
      {
        explode: true,
        "in": "query",
        name: "status",
      },
    ],
  },
  responses: {
    "200": {
      description: "successful operation",
      content: {
        "application/json": z.array(PetSchema),
      },
    },
    "400": {
      description: "Invalid status value",
    },
    "default": {
      description: "Unexpected error",
    },
  },
  summary: "Finds Pets by status.",
  description: "Multiple status values can be provided with comma separated strings.",
} as const))();
export type FindPetsByStatusRequest = typeof findPetsByStatusOperation.request;
export type FindPetsByStatusResponses = typeof findPetsByStatusOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type FindPetsByStatusInput = z.output<typeof findPetsByStatusOperation.request.query>;

export const findPetsByTagsOperation = /* @__PURE__ */ (() => ({
  operationId: "findPetsByTags",
  method: "get",
  path: "/pet/findByTags",
  tags: ["pet"],
  security: [
    {
      petstore_auth: ["write:pets", "read:pets"],
    },
  ],
  request: {
    query: z.object({
      tags: z.array(z.string()).describe("Tags to filter by"),
    }),
    serialization: [
      {
        explode: true,
        "in": "query",
        name: "tags",
      },
    ],
  },
  responses: {
    "200": {
      description: "successful operation",
      content: {
        "application/json": z.array(PetSchema),
      },
    },
    "400": {
      description: "Invalid tag value",
    },
    "default": {
      description: "Unexpected error",
    },
  },
  summary: "Finds Pets by tags.",
  description: "Multiple tags can be provided with comma separated strings. Use tag1, tag2, tag3 for testing.",
} as const))();
export type FindPetsByTagsRequest = typeof findPetsByTagsOperation.request;
export type FindPetsByTagsResponses = typeof findPetsByTagsOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type FindPetsByTagsInput = z.output<typeof findPetsByTagsOperation.request.query>;

export const getPetByIdOperation = /* @__PURE__ */ (() => ({
  operationId: "getPetById",
  method: "get",
  path: "/pet/{petId}",
  tags: ["pet"],
  security: [
    {
      api_key: [],
    },
    {
      petstore_auth: ["write:pets", "read:pets"],
    },
  ],
  request: {
    params: z.object({
      petId: z.int().describe("ID of pet to return"),
    }),
  },
  responses: {
    "200": {
      description: "successful operation",
      content: {
        "application/json": PetSchema,
      },
    },
    "400": {
      description: "Invalid ID supplied",
    },
    "404": {
      description: "Pet not found",
    },
    "default": {
      description: "Unexpected error",
    },
  },
  summary: "Find pet by ID.",
  description: "Returns a single pet.",
} as const))();
export type GetPetByIdRequest = typeof getPetByIdOperation.request;
export type GetPetByIdResponses = typeof getPetByIdOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type GetPetByIdInput = z.output<typeof getPetByIdOperation.request.params>;

export const updatePetWithFormOperation = /* @__PURE__ */ (() => ({
  operationId: "updatePetWithForm",
  method: "post",
  path: "/pet/{petId}",
  tags: ["pet"],
  security: [
    {
      petstore_auth: ["write:pets", "read:pets"],
    },
  ],
  request: {
    params: z.object({
      petId: z.int().describe("ID of pet that needs to be updated"),
    }),
    query: z.object({
      name: z.string().describe("Name of pet that needs to be updated").optional(),
      status: z.string().describe("Status of pet that needs to be updated").optional(),
    }),
  },
  responses: {
    "200": {
      description: "successful operation",
      content: {
        "application/json": PetSchema,
      },
    },
    "400": {
      description: "Invalid input",
    },
    "default": {
      description: "Unexpected error",
    },
  },
  summary: "Updates a pet in the store with form data.",
  description: "Updates a pet resource based on the form data.",
} as const))();
export type UpdatePetWithFormRequest = typeof updatePetWithFormOperation.request;
export type UpdatePetWithFormResponses = typeof updatePetWithFormOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type UpdatePetWithFormInput = z.output<typeof updatePetWithFormOperation.request.params> & z.output<typeof updatePetWithFormOperation.request.query>;

export const deletePetOperation = /* @__PURE__ */ (() => ({
  operationId: "deletePet",
  method: "delete",
  path: "/pet/{petId}",
  tags: ["pet"],
  security: [
    {
      petstore_auth: ["write:pets", "read:pets"],
    },
  ],
  request: {
    params: z.object({
      petId: z.int().describe("Pet id to delete"),
    }),
    headers: z.object({
      api_key: z.string().optional(),
    }),
  },
  responses: {
    "200": {
      description: "Pet deleted",
    },
    "400": {
      description: "Invalid pet value",
    },
    "default": {
      description: "Unexpected error",
    },
  },
  summary: "Deletes a pet.",
  description: "Delete a pet.",
} as const))();
export type DeletePetRequest = typeof deletePetOperation.request;
export type DeletePetResponses = typeof deletePetOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type DeletePetInput = z.output<typeof deletePetOperation.request.params>;

export const uploadFileOperation = /* @__PURE__ */ (() => ({
  operationId: "uploadFile",
  method: "post",
  path: "/pet/{petId}/uploadImage",
  tags: ["pet"],
  security: [
    {
      petstore_auth: ["write:pets", "read:pets"],
    },
  ],
  request: {
    params: z.object({
      petId: z.int().describe("ID of pet to update"),
    }),
    query: z.object({
      additionalMetadata: z.string().describe("Additional Metadata").optional(),
    }),
  },
  responses: {
    "200": {
      description: "successful operation",
      content: {
        "application/json": ApiResponseSchema,
      },
    },
    "400": {
      description: "No file uploaded",
    },
    "404": {
      description: "Pet not found",
    },
    "default": {
      description: "Unexpected error",
    },
  },
  summary: "Uploads an image.",
  description: "Upload image of the pet.",
} as const))();
export type UploadFileRequest = typeof uploadFileOperation.request;
export type UploadFileResponses = typeof uploadFileOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type UploadFileInput = z.output<typeof uploadFileOperation.request.params> & z.output<typeof uploadFileOperation.request.query>;

export const getInventoryOperation = /* @__PURE__ */ (() => ({
  operationId: "getInventory",
  method: "get",
  path: "/store/inventory",
  tags: ["store"],
  security: [
    {
      api_key: [],
    },
  ],
  request: {},
  responses: {
    "200": {
      description: "successful operation",
      content: {
        "application/json": z.record(z.string(), z.int32()),
      },
    },
    "default": {
      description: "Unexpected error",
    },
  },
  summary: "Returns pet inventories by status.",
  description: "Returns a map of status codes to quantities.",
} as const))();
export type GetInventoryRequest = typeof getInventoryOperation.request;
export type GetInventoryResponses = typeof getInventoryOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type GetInventoryInput = Record<string, never>;

export const placeOrderOperation = /* @__PURE__ */ (() => ({
  operationId: "placeOrder",
  method: "post",
  path: "/store/order",
  tags: ["store"],
  request: {
    body: OrderSchema.optional(),
  },
  responses: {
    "200": {
      description: "successful operation",
      content: {
        "application/json": OrderSchema,
      },
    },
    "400": {
      description: "Invalid input",
    },
    "422": {
      description: "Validation exception",
    },
    "default": {
      description: "Unexpected error",
    },
  },
  summary: "Place an order for a pet.",
  description: "Place a new order in the store.",
} as const))();
export type PlaceOrderRequest = typeof placeOrderOperation.request;
export type PlaceOrderResponses = typeof placeOrderOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type PlaceOrderInput = Partial<NonNullable<z.output<typeof placeOrderOperation.request.body>>>;

export const getOrderByIdOperation = /* @__PURE__ */ (() => ({
  operationId: "getOrderById",
  method: "get",
  path: "/store/order/{orderId}",
  tags: ["store"],
  request: {
    params: z.object({
      orderId: z.int().describe("ID of order that needs to be fetched"),
    }),
  },
  responses: {
    "200": {
      description: "successful operation",
      content: {
        "application/json": OrderSchema,
      },
    },
    "400": {
      description: "Invalid ID supplied",
    },
    "404": {
      description: "Order not found",
    },
    "default": {
      description: "Unexpected error",
    },
  },
  summary: "Find purchase order by ID.",
  description: "For valid response try integer IDs with value <= 5 or > 10. Other values will generate exceptions.",
} as const))();
export type GetOrderByIdRequest = typeof getOrderByIdOperation.request;
export type GetOrderByIdResponses = typeof getOrderByIdOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type GetOrderByIdInput = z.output<typeof getOrderByIdOperation.request.params>;

export const deleteOrderOperation = /* @__PURE__ */ (() => ({
  operationId: "deleteOrder",
  method: "delete",
  path: "/store/order/{orderId}",
  tags: ["store"],
  request: {
    params: z.object({
      orderId: z.int().describe("ID of the order that needs to be deleted"),
    }),
  },
  responses: {
    "200": {
      description: "order deleted",
    },
    "400": {
      description: "Invalid ID supplied",
    },
    "404": {
      description: "Order not found",
    },
    "default": {
      description: "Unexpected error",
    },
  },
  summary: "Delete purchase order by identifier.",
  description: "For valid response try integer IDs with value < 1000. Anything above 1000 or non-integers will generate API errors.",
} as const))();
export type DeleteOrderRequest = typeof deleteOrderOperation.request;
export type DeleteOrderResponses = typeof deleteOrderOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type DeleteOrderInput = z.output<typeof deleteOrderOperation.request.params>;

export const createUserOperation = /* @__PURE__ */ (() => ({
  operationId: "createUser",
  method: "post",
  path: "/user",
  tags: ["user"],
  request: {
    body: UserSchema.optional(),
  },
  responses: {
    "200": {
      description: "successful operation",
      content: {
        "application/json": UserSchema,
      },
    },
    "default": {
      description: "Unexpected error",
    },
  },
  summary: "Create user.",
  description: "This can only be done by the logged in user.",
} as const))();
export type CreateUserRequest = typeof createUserOperation.request;
export type CreateUserResponses = typeof createUserOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type CreateUserInput = Partial<NonNullable<z.output<typeof createUserOperation.request.body>>>;

export const createUsersWithListInputOperation = /* @__PURE__ */ (() => ({
  operationId: "createUsersWithListInput",
  method: "post",
  path: "/user/createWithList",
  tags: ["user"],
  request: {
    body: z.array(UserSchema).optional(),
  },
  responses: {
    "200": {
      description: "Successful operation",
      content: {
        "application/json": UserSchema,
      },
    },
    "default": {
      description: "Unexpected error",
    },
  },
  summary: "Creates list of users with given input array.",
  description: "Creates list of users with given input array.",
} as const))();
export type CreateUsersWithListInputRequest = typeof createUsersWithListInputOperation.request;
export type CreateUsersWithListInputResponses = typeof createUsersWithListInputOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type CreateUsersWithListInputInput = { body?: NonNullable<z.output<typeof createUsersWithListInputOperation.request.body>> };

export const loginUserOperation = /* @__PURE__ */ (() => ({
  operationId: "loginUser",
  method: "get",
  path: "/user/login",
  tags: ["user"],
  request: {
    query: z.object({
      password: z.string().describe("The password for login in clear text").optional(),
      username: z.string().describe("The user name for login").optional(),
    }),
  },
  responses: {
    "200": {
      description: "successful operation",
      headers: z.object({
        "x-expires-after": z.iso.datetime().optional(),
        "x-rate-limit": z.int32().optional(),
      }),
      content: {
        "application/json": z.string(),
      },
    },
    "400": {
      description: "Invalid username/password supplied",
    },
    "default": {
      description: "Unexpected error",
    },
  },
  summary: "Logs user into the system.",
  description: "Log into the system.",
} as const))();
export type LoginUserRequest = typeof loginUserOperation.request;
export type LoginUserResponses = typeof loginUserOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type LoginUserInput = z.output<typeof loginUserOperation.request.query>;

export const logoutUserOperation = {
  operationId: "logoutUser",
  method: "get",
  path: "/user/logout",
  tags: ["user"],
  request: {},
  responses: {
    "200": {
      description: "successful operation",
    },
    "default": {
      description: "Unexpected error",
    },
  },
  summary: "Logs out current logged in user session.",
  description: "Log user out of the system.",
} as const;
export type LogoutUserRequest = typeof logoutUserOperation.request;
export type LogoutUserResponses = typeof logoutUserOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type LogoutUserInput = Record<string, never>;

export const getUserByNameOperation = /* @__PURE__ */ (() => ({
  operationId: "getUserByName",
  method: "get",
  path: "/user/{username}",
  tags: ["user"],
  request: {
    params: z.object({
      username: z.string().describe("The name that needs to be fetched. Use user1 for testing"),
    }),
  },
  responses: {
    "200": {
      description: "successful operation",
      content: {
        "application/json": UserSchema,
      },
    },
    "400": {
      description: "Invalid username supplied",
    },
    "404": {
      description: "User not found",
    },
    "default": {
      description: "Unexpected error",
    },
  },
  summary: "Get user by user name.",
  description: "Get user detail based on username.",
} as const))();
export type GetUserByNameRequest = typeof getUserByNameOperation.request;
export type GetUserByNameResponses = typeof getUserByNameOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type GetUserByNameInput = z.output<typeof getUserByNameOperation.request.params>;

export const updateUserOperation = /* @__PURE__ */ (() => ({
  operationId: "updateUser",
  method: "put",
  path: "/user/{username}",
  tags: ["user"],
  request: {
    params: z.object({
      username: z.string().describe("name that need to be deleted"),
    }),
    body: UserSchema.optional(),
  },
  responses: {
    "200": {
      description: "successful operation",
    },
    "400": {
      description: "bad request",
    },
    "404": {
      description: "user not found",
    },
    "default": {
      description: "Unexpected error",
    },
  },
  summary: "Update user resource.",
  description: "This can only be done by the logged in user.",
} as const))();
export type UpdateUserRequest = typeof updateUserOperation.request;
export type UpdateUserResponses = typeof updateUserOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type UpdateUserInput = { [K in keyof z.output<typeof updateUserOperation.request.params> as K extends "username" ? "path_username" : K]: z.output<typeof updateUserOperation.request.params>[K] } & Partial<NonNullable<z.output<typeof updateUserOperation.request.body>>>;

export const deleteUserOperation = /* @__PURE__ */ (() => ({
  operationId: "deleteUser",
  method: "delete",
  path: "/user/{username}",
  tags: ["user"],
  request: {
    params: z.object({
      username: z.string().describe("The name that needs to be deleted"),
    }),
  },
  responses: {
    "200": {
      description: "User deleted",
    },
    "400": {
      description: "Invalid username supplied",
    },
    "404": {
      description: "User not found",
    },
    "default": {
      description: "Unexpected error",
    },
  },
  summary: "Delete user resource.",
  description: "This can only be done by the logged in user.",
} as const))();
export type DeleteUserRequest = typeof deleteUserOperation.request;
export type DeleteUserResponses = typeof deleteUserOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type DeleteUserInput = z.output<typeof deleteUserOperation.request.params>;

export const routes = [updatePetOperation, addPetOperation, findPetsByStatusOperation, findPetsByTagsOperation, getPetByIdOperation, updatePetWithFormOperation, deletePetOperation, uploadFileOperation, getInventoryOperation, placeOrderOperation, getOrderByIdOperation, deleteOrderOperation, createUserOperation, createUsersWithListInputOperation, loginUserOperation, logoutUserOperation, getUserByNameOperation, updateUserOperation, deleteUserOperation] as const;
function routeMethod(method: string): string { return /^(get|put|post|delete|options|head|patch|trace|query)$/i.test(method) ? method.toLowerCase() : method; }
type GeneratedRouteOperation = { method: string; path: string; request?: unknown };
export type RouteOperation = typeof routes[number] extends never ? GeneratedRouteOperation : typeof routes[number];
export type RouteMatchSuccess<Op extends GeneratedRouteOperation = RouteOperation> = { success: true; operation: Op; params: unknown; query: unknown; headers: unknown; cookies: unknown; body: unknown };
export type RouteMatchError<Op extends GeneratedRouteOperation = RouteOperation> =
  | { code: "notFound"; message: string }
  | { code: "validation"; message: string; operation: Op; location: "params" | "query" | "headers" | "cookies" | "body"; issues: z.core.$ZodIssue[] }
  | { code: "body"; message: string; operation: Op; cause: unknown };
export type RouteMatchFailure<Op extends GeneratedRouteOperation = RouteOperation> = { success: false; error: RouteMatchError<Op> };
export type RouteMatchResult<Op extends GeneratedRouteOperation = RouteOperation> = RouteMatchSuccess<Op> | RouteMatchFailure<Op>;
export type RouteRequest = {
  method: string;
  url?: string;
  path?: string;
  originalUrl?: string;
  headers?: unknown;
  query?: unknown;
  cookies?: unknown;
  body?: unknown;
  bodyUsed?: boolean;
  json?: () => Promise<unknown>;
};
type RouteMatcherNode = { operation?: RouteOperation; literals: Record<string, RouteMatcherNode>; param?: { name: string; node: RouteMatcherNode } };
type RouteMatcher = { exact: Record<string, RouteOperation>; dynamic: Record<string, Record<number, RouteMatcherNode>> };
export type RouteCandidate<Op extends GeneratedRouteOperation = RouteOperation> = { operation: Op; params: Record<string, unknown>; decodeFailed: boolean };
export type RouteParseOptions = { readBody?: boolean; body?: z.ZodType };
type RouteValueLocation = "params" | "query" | "headers" | "cookies";
type RouteRequestSchemas = Partial<Record<RouteValueLocation, z.ZodType>> & {
  body?: unknown;
  serialization?: readonly { in: string; name: string; explode?: boolean; contentType?: string; required?: boolean }[];
};
/** What a schema expects of a value that arrives as text. */
type RouteValueKind = "string" | "number" | "boolean" | "other" | { array: RouteValueKind };

const routeMatcher = buildRouteMatcher(routes);

/** Matches and validates in one step. */
export async function getRoute(request: RouteRequest, options: RouteParseOptions = {}): Promise<RouteMatchResult> {
  const candidate = findRoute(request);
  if (!candidate) {
    const method = request.method.toUpperCase();
    return { success: false, error: { code: "notFound", message: `No route matched ${method} ${routeRequestPathname(request)}.` } };
  }
  return parseRoute(request, candidate, options);
}

/** Matches method and path only; nothing is validated, so a caller can authenticate first. */
export function findRoute(request: RouteRequest): RouteCandidate | undefined {
  return matchRoute(routeMethod(request.method), routeRequestPathname(request));
}

/** Validates a matched request's parts. `body` replaces the operation's body schema (a refined one, say). */
export async function parseRoute<Op extends GeneratedRouteOperation>(request: RouteRequest, candidate: RouteCandidate<Op>, options: RouteParseOptions = {}): Promise<RouteMatchResult<Op>> {
  const operation = candidate.operation;
  if (candidate.decodeFailed) {
    return {
      success: false,
      error: { code: "validation", message: "Path parameters could not be decoded.", operation, location: "params", issues: [] },
    };
  }
  const requestSchemas = operation.request as RouteRequestSchemas;
  const rawHeaders = routeHeaderValues(request.headers);
  const params = routeCoerceRecord(candidate.params, requestSchemas, "params");
  const whole = requestSchemas.serialization?.find(item => item.in === "querystring");
  let query: unknown = routeCoerceRecord(routeQueryValues(request), requestSchemas, "query");
  if (whole) {
    const raw = new URL(request.url ?? request.originalUrl ?? request.path ?? "/", "http://sdksmith.local").search.slice(1);
    if (!raw && request.query === undefined) query = undefined;
    else if (whole.contentType === "application/json") {
      try { query = raw ? JSON.parse(decodeURIComponent(raw)) : request.query; }
      catch { return { success: false, error: { code: "validation", operation, location: "query", message: "Invalid JSON query string.", issues: [] } }; }
    }
  }
  const headers = routeCoerceRecord(rawHeaders, requestSchemas, "headers");
  const cookies = routeCoerceRecord(routeCookieValues(request, rawHeaders), requestSchemas, "cookies");
  const parsedParams = validateRouteInput(operation, "params", requestSchemas.params, params);
  if (!parsedParams.success) return parsedParams;
  const parsedQuery = validateRouteInput(operation, "query", requestSchemas.query, query);
  if (!parsedQuery.success) return parsedQuery;
  const parsedHeaders = validateRouteInput(operation, "headers", requestSchemas.headers, headers);
  if (!parsedHeaders.success) return parsedHeaders;
  const parsedCookies = validateRouteInput(operation, "cookies", requestSchemas.cookies, cookies);
  if (!parsedCookies.success) return parsedCookies;
  const bodyResult = await routeBodyValue(request, operation, options.readBody !== false);
  if (!bodyResult.success) return bodyResult;
  const bodySchema = routeBodySchema(options.body ?? requestSchemas.body, headers, bodyResult.value);
  if (bodySchema === false) {
    return { success: false, error: { code: "body", message: `Content type ${String(headers["content-type"] ?? "(none)")} is not accepted.`, operation, cause: undefined } };
  }
  const parsedBody = validateRouteInput(operation, "body", bodySchema, bodyResult.value);
  if (!parsedBody.success) return parsedBody;
  return {
    success: true,
    operation,
    params: parsedParams.value,
    query: parsedQuery.value,
    headers: parsedHeaders.value,
    cookies: parsedCookies.value,
    body: parsedBody.value,
  };
}

// An operation with several request media types has a map of body schemas; the request's content type picks one.
// false: the content type is not one of them.
function routeBodySchema(schema: unknown, headers: Record<string, unknown>, body: unknown): z.ZodType | undefined | false {
  if (schema === undefined || schema instanceof z.ZodType) return schema;
  const schemas = schema as Record<string, z.ZodType>;
  const contentType = String(headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();
  const key = Object.keys(schemas).find((mediaType) => mediaType.toLowerCase() === contentType);
  if (key !== undefined) return schemas[key];
  if (body === undefined && contentType === "") return Object.values(schemas)[0];
  return false;
}

function buildRouteMatcher(items: readonly RouteOperation[]): RouteMatcher {
  const matcher: RouteMatcher = { exact: Object.create(null), dynamic: Object.create(null) };
  for (const operation of items) {
    const segments = routePathSegments(operation.path);
    const hasParams = segments.some((segment) => segment.startsWith("{") && segment.endsWith("}"));
    if (!hasParams) {
      matcher.exact[`${operation.method}:${operation.path}`] = operation;
      continue;
    }
    const methodBuckets = matcher.dynamic[operation.method] ??= Object.create(null);
    let node = methodBuckets[segments.length] ??= { literals: Object.create(null) };
    for (const segment of segments) {
      const isParam = segment.startsWith("{") && segment.endsWith("}");
      if (isParam) {
        const name = segment.slice(1, -1);
        node.param ??= { name, node: { literals: Object.create(null) } };
        node = node.param.node;
      } else {
        node = node.literals[segment] ??= { literals: Object.create(null) };
      }
    }
    node.operation ??= operation;
  }
  return matcher;
}

function matchRoute(method: string, pathname: string): RouteCandidate | undefined {
  const exact = routeMatcher.exact[`${method}:${pathname}`];
  if (exact) return { operation: exact, params: {}, decodeFailed: false };
  const segments = routePathSegments(pathname);
  const root = routeMatcher.dynamic[method]?.[segments.length];
  if (!root) return undefined;
  const params: Record<string, unknown> = {};
  let decodeFailed = false;
  const operation = matchRouteNode(root, segments, 0, params, () => { decodeFailed = true; });
  return operation ? { operation, params, decodeFailed } : undefined;
}

function matchRouteNode(node: RouteMatcherNode, segments: string[], index: number, params: Record<string, unknown>, onDecodeFailed: () => void): RouteOperation | undefined {
  if (index === segments.length) return node.operation;
  const segment = segments[index]!;
  const literal = node.literals[segment];
  if (literal) {
    const operation = matchRouteNode(literal, segments, index + 1, params, onDecodeFailed);
    if (operation) return operation;
  }
  if (!node.param) return undefined;
  const before = params[node.param.name];
  try {
    params[node.param.name] = decodeURIComponent(segment);
  } catch {
    params[node.param.name] = segment;
    onDecodeFailed();
  }
  const operation = matchRouteNode(node.param.node, segments, index + 1, params, onDecodeFailed);
  if (operation) return operation;
  if (before === undefined) delete params[node.param.name];
  else params[node.param.name] = before;
  return undefined;
}

function routeRequestPathname(request: RouteRequest): string {
  const value = request.path ?? request.originalUrl ?? request.url ?? "/";
  const url = new URL(value, "http://sdksmith.local");
  return url.pathname || "/";
}

function routePathSegments(pathname: string): string[] {
  return pathname.split("/").filter((segment) => segment.length > 0);
}

// These three return values as received: text, or whatever a framework already parsed. routeCoerceRecord types them.
function routeQueryValues(request: RouteRequest): Record<string, unknown> {
  if (request.query !== undefined) return routeRecord(request.query);
  const url = new URL(request.url ?? request.originalUrl ?? request.path ?? "/", "http://sdksmith.local");
  const values: Record<string, unknown> = {};
  url.searchParams.forEach((value, key) => {
    if (values[key] === undefined) values[key] = value;
    else values[key] = Array.isArray(values[key]) ? [...values[key], value] : [values[key], value];
  });
  return values;
}

function routeHeaderValues(headers: unknown): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  if (!headers) return values;
  const maybeHeaders = headers as { forEach?: (callback: (value: string, key: string) => void) => void; entries?: () => Iterable<[string, unknown]> };
  if (typeof maybeHeaders.forEach === "function") {
    maybeHeaders.forEach((value, key) => { values[key.toLowerCase()] = value; });
    return values;
  }
  const entries = typeof maybeHeaders.entries === "function" ? Array.from(maybeHeaders.entries()) : Object.entries(headers as Record<string, unknown>);
  for (const [key, value] of entries) values[key.toLowerCase()] = value;
  return values;
}

function routeCookieValues(request: RouteRequest, headers: Record<string, unknown>): Record<string, unknown> {
  if (request.cookies !== undefined) return routeRecord(request.cookies);
  const cookieHeader = headers.cookie;
  if (typeof cookieHeader !== "string") return {};
  const cookies: Record<string, unknown> = {};
  for (const part of cookieHeader.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) cookies[key] = value;
  }
  return cookies;
}

async function routeBodyValue<Op extends GeneratedRouteOperation>(request: RouteRequest, operation: Op, readBody: boolean): Promise<{ success: true; value: unknown } | RouteMatchFailure<Op>> {
  if (!readBody || (request.body === null && typeof request.json === "function")) return { success: true, value: undefined };
  if (typeof request.json === "function" && request.bodyUsed !== true) {
    try {
      return { success: true, value: await request.json() };
    } catch (cause) {
      return { success: false, error: { code: "body", message: "Request body could not be parsed.", operation, cause } };
    }
  }
  return { success: true, value: request.body };
}

function validateRouteInput<Op extends GeneratedRouteOperation>(operation: Op, location: "params" | "query" | "headers" | "cookies" | "body", schema: z.ZodType | undefined, value: unknown): { success: true; value: unknown } | RouteMatchFailure<Op> {
  if (!schema) return { success: true, value };
  const result = schema.safeParse(value);
  if (result.success) return { success: true, value: result.data };
  return { success: false, error: { code: "validation", message: `${location} validation failed.`, operation, location, issues: result.error.issues } };
}

function routeRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? { ...(value as Record<string, unknown>) } : {};
}

// Path, query, header and cookie values arrive as text, so each is read as the type its schema declares:
// "123" stays text for a string and becomes 123 for a number, and one value for an array is an array of one.
function routeCoerceRecord(values: Record<string, unknown>, schemas: RouteRequestSchemas, location: RouteValueLocation): Record<string, unknown> {
  const shape = routeSchemaShape(schemas[location]);
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    const kind = shape && Object.hasOwn(shape, key) ? routeValueKind(shape[key]) : "other";
    result[key] = routeCoerceValue(value, kind, routeListSeparator(schemas, location, key));
  }
  return result;
}

function routeSchemaShape(schema: unknown): Record<string, unknown> | undefined {
  const def = (schema as { def?: { type?: unknown; shape?: unknown } } | undefined)?.def;
  if (def?.type === "optional") return routeSchemaShape((schema as z.ZodOptional).unwrap());
  return def?.type === "object" && typeof def.shape === "object" && def.shape !== null ? (def.shape as Record<string, unknown>) : undefined;
}

// How one text value holds a list: path and header lists are comma-separated (style simple), and query and cookie
// lists repeat the name unless the parameter says explode: false.
function routeListSeparator(schemas: RouteRequestSchemas, location: RouteValueLocation, name: string): RegExp | undefined {
  if (location === "params") return /,/;
  if (location === "headers") return /\s*,\s*/;
  const where = location === "query" ? "query" : "cookie";
  const declared = schemas.serialization?.find((item) => item.in === where && item.name === name);
  return declared?.explode === false ? /,/ : undefined;
}

const routeValueKinds = new WeakMap<object, RouteValueKind>();

function routeValueKind(schema: unknown, depth = 0): RouteValueKind {
  if (typeof schema !== "object" || schema === null || depth > 16) return "other";
  const known = routeValueKinds.get(schema);
  if (known !== undefined) return known;
  const kind = routeValueKindOf((schema as { def?: Record<string, unknown> }).def, depth);
  routeValueKinds.set(schema, kind);
  return kind;
}

function routeValueKindOf(def: Record<string, unknown> | undefined, depth: number): RouteValueKind {
  switch (def?.type) {
    case "string":
    case "template_literal":
      return "string";
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    case "enum":
      return routeLiteralKind(Object.values((def.entries ?? {}) as Record<string, unknown>));
    case "literal":
      return routeLiteralKind((def.values ?? []) as unknown[]);
    case "array":
      return { array: routeValueKind(def.element, depth + 1) };
    case "optional":
    case "nullable":
    case "default":
    case "prefault":
    case "catch":
    case "readonly":
    case "nonoptional":
      return routeValueKind(def.innerType, depth + 1);
    case "pipe":
      return routeValueKind(def.in, depth + 1);
    case "lazy":
      return typeof def.getter === "function" ? routeValueKind((def.getter as () => unknown)(), depth + 1) : "other";
    case "union": {
      const options = ((def.options ?? []) as { def?: { type?: unknown } }[]).filter((option) => option?.def?.type !== "null");
      return routeSameKind(options.map((option) => routeValueKind(option, depth + 1)));
    }
    case "intersection":
      return routeSameKind([routeValueKind(def.left, depth + 1), routeValueKind(def.right, depth + 1)]);
    default:
      return "other";
  }
}

function routeLiteralKind(values: unknown[]): RouteValueKind {
  const types = new Set(values.filter((value) => value !== null).map((value) => typeof value));
  if (types.size !== 1) return "other";
  const [type] = types;
  return type === "string" || type === "number" || type === "boolean" ? type : "other";
}

// Alternatives that agree on a kind share it; ones that differ (a string or a number) are guessed from the text.
function routeSameKind(kinds: RouteValueKind[]): RouteValueKind {
  if (kinds.length === 0) return "other";
  const first = JSON.stringify(kinds[0]);
  return kinds.every((kind) => JSON.stringify(kind) === first) ? kinds[0]! : "other";
}

function routeCoerceValue(value: unknown, kind: RouteValueKind, separator: RegExp | undefined): unknown {
  if (typeof kind === "object") {
    const items = Array.isArray(value) ? value : typeof value === "string" && separator ? (value === "" ? [] : value.split(separator)) : [value];
    return items.map((item) => routeCoerceValue(item, kind.array, undefined));
  }
  // A repeated name where one value is expected stays a list, for validation to refuse.
  if (Array.isArray(value)) return value.map((item) => routeCoerceValue(item, kind, undefined));
  if (typeof value !== "string" || kind === "string") return value;
  if (kind === "number") return routeNumberPattern.test(value) ? Number(value) : value;
  if (kind === "boolean") return value === "true" ? true : value === "false" ? false : value;
  return coerceRouteScalar(value);
}

const routeNumberPattern = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;

// For a value whose schema names no single type: text that reads as a boolean or a number becomes one.
function coerceRouteScalar(value: unknown): unknown {
  if (typeof value !== "string") return value;
  if (value === "true") return true;
  if (value === "false") return false;
  if (routeNumberPattern.test(value)) return Number(value);
  return value;
}
