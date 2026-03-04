import React, { useEffect, useMemo, useState } from "react";
import { Alert, FlatList, Modal, Pressable, SafeAreaView, Text, TextInput, View } from "react-native";
import MapView, { Marker } from "react-native-maps";
import * as Location from "expo-location";
import { supabase } from "../lib/supabase";

type Court = {
  id: string;
  name: string;
  address: string | null;
  lat: number;
  lng: number;
};

type VoteRow = { vote: number; created_at: string };
type CommentRow = { id: string; body: string; created_at: string };

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number) {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function computeLiveScore(votes: VoteRow[]) {
  const now = Date.now();
  const windowMs = 2 * 60 * 60 * 1000;
  let score = 0;
  for (const v of votes) {
    const age = now - new Date(v.created_at).getTime();
    if (age < 0 || age > windowMs) continue;
    const w = 1 - age / windowMs;
    score += v.vote * w;
  }
  return score;
}

function labelFromScore(score: number) {
  if (score >= 1.2) return "Likely running";
  if (score >= 0.4) return "Maybe running";
  if (score <= -1.2) return "Likely dead";
  if (score <= -0.4) return "Maybe dead";
  return "Unclear";
}

export default function Home() {
  console.log("ENV URL:", process.env.EXPO_PUBLIC_SUPABASE_URL);
  console.log("ENV KEY starts sb_publishable:", (process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY||"").startsWith("sb_publishable_"));

  console.log("ENV URL:", process.env.EXPO_PUBLIC_SUPABASE_URL);
  console.log("ENV KEY starts sb_publishable:", (process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY||"").startsWith("sb_publishable_"));

  const [status, setStatus] = useState("Requesting location…");
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);

  const [courts, setCourts] = useState<Court[]>([]);
  const [selected, setSelected] = useState<Court | null>(null);

  const [votes, setVotes] = useState<VoteRow[]>([]);
  const [comments, setComments] = useState<CommentRow[]>([]);
  const [commentDraft, setCommentDraft] = useState("");

  const nearbyCourts = useMemo(() => {
    if (!coords) return [];
    return courts
      .map((c) => ({ ...c, dist: haversineMeters(coords.lat, coords.lng, c.lat, c.lng) }))
      .filter((c) => c.dist <= 5000)
      .sort((a, b) => a.dist - b.dist);
  }, [courts, coords]);

  const score = useMemo(() => computeLiveScore(votes), [votes]);
  const scoreLabel = useMemo(() => labelFromScore(score), [score]);

  useEffect(() => {
    (async () => {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== "granted") {
        setStatus("Location denied. Enable it in iOS Settings and reopen.");
        return;
      }
      const loc = await Location.getCurrentPositionAsync({});
      setCoords({ lat: loc.coords.latitude, lng: loc.coords.longitude });
      setStatus("Loading courts…");
    })();
  }, []);

  useEffect(() => {
    if (!coords) return;
    loadCourts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coords?.lat, coords?.lng]);

  async function loadCourts() {
    setStatus("Loading courts…");
    const { data, error } = await supabase
      .from("courts")
      .select("id,name,address,lat,lng")
      .order("created_at", { ascending: false })
      .limit(500);

    if (error) {
      setStatus(`Error loading courts: ${error.message}`);
      return;
    }
    setCourts((data ?? []) as Court[]);
    setStatus("");
  }

  async function loadCourtDetail(courtId: string) {
    const sinceVotes = new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString();

    const { data: vData, error: vErr } = await supabase
      .from("votes")
      .select("vote,created_at")
      .eq("court_id", courtId)
      .gte("created_at", sinceVotes)
      .order("created_at", { ascending: false });

    if (vErr) Alert.alert("Votes error", vErr.message);

    const { data: cData, error: cErr } = await supabase
      .from("comments")
      .select("id,body,created_at")
      .eq("court_id", courtId)
      .order("created_at", { ascending: false })
      .limit(30);

    if (cErr) Alert.alert("Comments error", cErr.message);

    setVotes((vData ?? []) as VoteRow[]);
    setComments((cData ?? []) as CommentRow[]);
  }

  async function castVote(vote: 1 | -1) {
    if (!selected) return;

    const { error } = await supabase.from("votes").insert({
      court_id: selected.id,
      vote,
    });

    if (error) return Alert.alert("Vote failed", error.message);
    await loadCourtDetail(selected.id);
  }

  async function postComment() {
    if (!selected) return;
    const body = commentDraft.trim();
    if (!body) return;

    const { error } = await supabase.from("comments").insert({
      court_id: selected.id,
      body,
    });

    if (error) return Alert.alert("Comment failed", error.message);

    setCommentDraft("");
    await loadCourtDetail(selected.id);
  }

  async function addCourtFromHere() {
    if (!coords) return;

    const name = `New Court (${new Date().toLocaleDateString()})`;

    const { error } = await supabase.from("courts").insert({
      name,
      address: null,
      lat: coords.lat,
      lng: coords.lng,
    });

    if (error) return Alert.alert("Add court failed", error.message);

    await loadCourts();
    Alert.alert("Added", "Court added at your current location (rename later).");
  }

  const initialRegion = useMemo(() => {
    if (!coords) return undefined;
    return {
      latitude: coords.lat,
      longitude: coords.lng,
      latitudeDelta: 0.04,
      longitudeDelta: 0.04,
    };
  }, [coords]);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: "#fff" }}>
      <View style={{ padding: 14, borderBottomWidth: 1, borderColor: "#eee" }}>
        <Text style={{ fontSize: 22, fontWeight: "700" }}>Pickup Hoops Live</Text>
        <Text style={{ color: "#666", marginTop: 4 }}>
          {status || "Tap a court to vote 👍👎 and comment."}
        </Text>

        <View style={{ flexDirection: "row", gap: 10, marginTop: 10 }}>
          <Pressable
            onPress={loadCourts}
            style={{ paddingVertical: 10, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: "#ddd" }}
          >
            <Text>Refresh</Text>
          </Pressable>

          <Pressable
            onPress={addCourtFromHere}
            style={{ paddingVertical: 10, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: "#ddd" }}
            disabled={!coords}
          >
            <Text>Add court here</Text>
          </Pressable>
        </View>
      </View>

      {coords && initialRegion ? (
        <MapView style={{ flex: 1 }} initialRegion={initialRegion}>
          <Marker coordinate={{ latitude: coords.lat, longitude: coords.lng }} title="You" />
          {nearbyCourts.map((c: any) => (
            <Marker
              key={c.id}
              coordinate={{ latitude: c.lat, longitude: c.lng }}
              title={c.name}
              description={c.address ?? "Court"}
              onPress={async () => {
                setSelected(c);
                setVotes([]);
                setComments([]);
                await loadCourtDetail(c.id);
              }}
            />
          ))}
        </MapView>
      ) : (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
          <Text style={{ color: "#666" }}>Waiting for location…</Text>
        </View>
      )}

      <View style={{ padding: 12, borderTopWidth: 1, borderColor: "#eee" }}>
        <Text style={{ fontWeight: "700", marginBottom: 6 }}>Nearby (within 5km)</Text>
        <FlatList
          data={nearbyCourts as any[]}
          keyExtractor={(item) => item.id}
          horizontal
          showsHorizontalScrollIndicator={false}
          renderItem={({ item }: any) => (
            <Pressable
              onPress={async () => {
                setSelected(item);
                setVotes([]);
                setComments([]);
                await loadCourtDetail(item.id);
              }}
              style={{
                paddingVertical: 10,
                paddingHorizontal: 12,
                borderRadius: 14,
                borderWidth: 1,
                borderColor: "#ddd",
                marginRight: 10,
              }}
            >
              <Text style={{ fontWeight: "600" }}>{item.name}</Text>
              <Text style={{ color: "#666", fontSize: 12 }}>{Math.round(item.dist)} m</Text>
            </Pressable>
          )}
          ListEmptyComponent={<Text style={{ color: "#666" }}>No courts yet nearby.</Text>}
        />
      </View>

      <Modal visible={!!selected} animationType="slide" onRequestClose={() => setSelected(null)}>
        <SafeAreaView style={{ flex: 1, backgroundColor: "#fff" }}>
          <View style={{ padding: 14, borderBottomWidth: 1, borderColor: "#eee" }}>
            <Text style={{ fontSize: 20, fontWeight: "800" }}>{selected?.name}</Text>
            <Text style={{ color: "#666" }}>{selected?.address ?? "No address"}</Text>
            <Text style={{ color: "#666", marginTop: 6 }}>
              Status: <Text style={{ fontWeight: "700" }}>{scoreLabel}</Text> (score {score.toFixed(2)} • votes {votes.length})
            </Text>

            <View style={{ flexDirection: "row", gap: 10, marginTop: 12 }}>
              <Pressable
                onPress={() => castVote(1)}
                style={{ flex: 1, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: "#ddd", alignItems: "center" }}
              >
                <Text style={{ fontWeight: "700" }}>👍 Game on</Text>
              </Pressable>
              <Pressable
                onPress={() => castVote(-1)}
                style={{ flex: 1, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: "#ddd", alignItems: "center" }}
              >
                <Text style={{ fontWeight: "700" }}>👎 Not running</Text>
              </Pressable>
            </View>

            <Pressable
              onPress={() => setSelected(null)}
              style={{ marginTop: 12, padding: 10, borderRadius: 12, borderWidth: 1, borderColor: "#ddd", alignItems: "center" }}
            >
              <Text>Close</Text>
            </Pressable>
          </View>

          <View style={{ padding: 14, flex: 1 }}>
            <Text style={{ fontWeight: "800", marginBottom: 8 }}>Comments</Text>

            <View style={{ flexDirection: "row", gap: 10 }}>
              <TextInput
                value={commentDraft}
                onChangeText={setCommentDraft}
                placeholder='e.g., "running full", "8 people", "ended 10 min ago"'
                style={{
                  flex: 1,
                  borderWidth: 1,
                  borderColor: "#ddd",
                  borderRadius: 14,
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                }}
              />
              <Pressable
                onPress={postComment}
                style={{ paddingHorizontal: 14, justifyContent: "center", borderWidth: 1, borderColor: "#ddd", borderRadius: 14 }}
              >
                <Text style={{ fontWeight: "700" }}>Post</Text>
              </Pressable>
            </View>

            <FlatList
              style={{ marginTop: 12 }}
              data={comments}
              keyExtractor={(item) => item.id}
              renderItem={({ item }) => (
                <View style={{ borderWidth: 1, borderColor: "#eee", borderRadius: 14, padding: 12, marginBottom: 10 }}>
                  <Text>{item.body}</Text>
                  <Text style={{ color: "#666", marginTop: 6, fontSize: 12 }}>
                    {new Date(item.created_at).toLocaleString()}
                  </Text>
                </View>
              )}
              ListEmptyComponent={<Text style={{ color: "#666", marginTop: 14 }}>No comments yet.</Text>}
            />
          </View>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}
