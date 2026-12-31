import type { SerializedHttpRequest, SerializedHttpResponse } from "./cassette.js";
export declare function requestToSerialized(request: Request, id?: string): Promise<SerializedHttpRequest>;
export declare function responseToSerialized(response: Response): Promise<SerializedHttpResponse>;
export declare function responseFromSerialized(response: SerializedHttpResponse): Response;
