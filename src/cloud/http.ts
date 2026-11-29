function unavailable(status: number) {
  if (status === 401 || status === 403)
    return "This deployment is protected by the hosting provider. Ask your tutor to open the production game address.";
  if (status === 404)
    return "The sign-in service was not included in this deployment. Ask your tutor to check the game deployment.";
  return "The sign-in service could not start. Ask your tutor to check the game deployment.";
}
export async function readApiResponse(response: Response) {
  const failure = () =>
    Object.assign(new Error(unavailable(response.status)), {
      status: response.status,
    });
  const result = await response.json().catch(() => {
    throw failure();
  });
  if (!result || typeof result !== "object" || Array.isArray(result))
    throw failure();
  if (!response.ok) {
    const message =
      typeof result.error === "string"
        ? result.error
        : response.status === 401 || response.status === 403
          ? unavailable(response.status)
          : result.error?.message || unavailable(response.status);
    throw Object.assign(new Error(message), { status: response.status });
  }
  return result;
}
