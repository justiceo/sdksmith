// AUTO-GENERATED FILE. DO NOT EDIT.

import * as z from "zod";
import { ApiResponseSchema, OrderSchema, PetSchema, UserSchema } from "./schema";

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
