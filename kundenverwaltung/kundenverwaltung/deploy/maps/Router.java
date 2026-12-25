import com.fasterxml.jackson.databind.ObjectMapper;
import com.graphhopper.*;
import com.graphhopper.util.*;
import com.graphhopper.util.shapes.GHPoint;
import java.io.*;
import java.nio.file.*;
import java.util.*;

/** One isolated job, read-only. Receives only coordinates on stdin. No HTTP listener. */
public final class Router {
    record Job(double[][] points, boolean optimize, boolean area, String[] colors) {}
    static final ObjectMapper json = new ObjectMapper();
    static final PrintStream output = System.out;
    static void send(Object data) throws IOException {
        output.println(json.writeValueAsString(data));
        output.flush();
    }
    static void query(Path folder, GraphHopper graph, BufferedReader in) throws Exception {
        Job job=json.readValue(in.readLine(),Job.class);
        int n=job.points.length;
        if (n<1 || n>42) throw new IllegalArgumentException();
        GHPoint[] points=new GHPoint[n];
        for (int i=0;i<n;i++) points[i]=new GHPoint(job.points[i][0],job.points[i][1]);
        if (job.optimize) {
            int[][] times=new int[n][n];
            for (int i=0;i<n;i++) for (int j=0;j<n;j++) {
                if (i==j) continue;
                var rsp=graph.route(new GHRequest(points[i],points[j]).setProfile("car")
                    .putHint("instructions",false).putHint("calc_points",false));
                times[i][j]=rsp.hasErrors() ? -1 : (int)Math.round(rsp.getBest().getTime()/1000d);
            }
            send(Map.of("seconds",times));
        }
        int[] order=job.optimize ? json.readValue(in.readLine(),int[].class) :
            java.util.stream.IntStream.range(0,n).toArray();
        var ordered=new ArrayList<GHPoint>();
        var paths=new ArrayList<PointList>();
        double meters=0;
        for (int i:order) {
            if (!job.area && !ordered.isEmpty()) {
                var prev=ordered.getLast();
                var rsp=graph.route(new GHRequest(prev,points[i]).setProfile("car").putHint("instructions",false));
                if (rsp.hasErrors()) { send(Map.of("unreachable",i)); return; }
                var path=rsp.getBest();
                var snapped=path.getWaypoints();
                if (snapped.size()<2) { send(Map.of("unreachable",i)); return; }
                for (int s=0;s<2;s++) {
                    var p=s==0 ? prev : points[i];
                    if (DistanceCalcEarth.DIST_EARTH.calcDist(p.lat,p.lon,snapped.getLat(s),snapped.getLon(s))>600) {
                        send(Map.of("unreachable",s==0 ? order[ordered.size()-1] : i)); return;
                    }
                }
                meters+=path.getDistance();
                paths.add(path.getPoints());
            }
            ordered.add(points[i]);
        }
        var view=new StreetMap(ordered,paths);
        String image=view.draw(folder,graph,ordered,paths,job.area,job.colors);
        send(Map.of("image",image,"meters",Math.round(meters),"markers",ordered.stream().map(view::position).toList()));
    }
    public static void main(String[] args) throws Exception {
        if (args.length==1 && "--check-renderer".equals(args[0])) {
            StreetMap.checkRenderer();
            return;
        }
        System.setOut(System.err);
        var folder=Path.of(args[0]);
        var graph=Roads.graph(folder).setAllowWrites(false);
        try {
            if (!graph.load()) throw new IOException("Missing roads");
            query(folder,graph,new BufferedReader(new InputStreamReader(System.in)));
        } finally { graph.close(); }
    }
}
