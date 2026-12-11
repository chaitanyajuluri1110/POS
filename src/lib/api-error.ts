type ApiHandler<Args extends unknown[]> = (...args: Args) => Promise<Response>;

export function withApiErrorHandling<Args extends unknown[]>(
  routeName: string,
  handler: ApiHandler<Args>,
): ApiHandler<Args> {
  return async (...args) => {
    try {
      return await handler(...args);
    } catch (error) {
      console.error(`${routeName} failed.`, error);
      return Response.json(
        { error: "An unexpected server error occurred. Please try again." },
        { status: 500 },
      );
    }
  };
}
