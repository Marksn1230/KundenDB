import com.graphhopper.GraphHopper;
import com.graphhopper.util.*;
import com.graphhopper.routing.ev.RoadClass;
import com.graphhopper.util.shapes.*;
import java.util.*;
import java.util.List;
import java.awt.*;
import java.awt.image.BufferedImage;
import java.awt.geom.Path2D;
import java.io.*;
import java.nio.file.*;
import javax.imageio.ImageIO;

/** Render the same road network used to compute the route. No external tile requests. */
final class StreetMap {
    static final int W=1440,H=900;
    double left=180,right=-180,north=-90,south=90,cx,cy,scale,sx;
    final List<Rectangle> labels=new ArrayList<>();
    // Exercise the same native font and PNG paths as a real map, without any regional data.
    static void checkRenderer() throws IOException {
        var image=new BufferedImage(200,64,BufferedImage.TYPE_INT_RGB);
        var g=image.createGraphics();
        try {
            var view=new StreetMap(List.of(new GHPoint(48.2,15.62)),List.of());
            String name="St. Pölten";
            view.label(g,name,100,40,18,Color.BLACK);
            if (view.labels.isEmpty() || g.getFont().canDisplayUpTo(name)!=-1)
                throw new IOException("Missing map font");
        } finally { g.dispose(); }
        if (!ImageIO.write(image,"png",OutputStream.nullOutputStream()))
            throw new IOException("Missing PNG writer");
    }

    StreetMap(List<GHPoint> points,List<PointList> paths) {
        for (var p:points) include(p.lat,p.lon);
        for (var line:paths) for (int i=0;i<line.size();i++) include(line.getLat(i),line.getLon(i));
        cx=(left+right)/2;
        cy=(north+south)/2;
        double factor=Math.cos(Math.toRadians(cy));
        scale=Math.min(69000,Math.min((W-180)/((right-left)*factor),(H-180)/(north-south)));
        sx=scale*factor;
    }
    void include(double lat,double lon) {
        left=Math.min(left,lon); right=Math.max(right,lon);
        north=Math.max(north,lat); south=Math.min(south,lat);
    }
    int x(double lon) { return (int)Math.round(W/2+(lon-cx)*sx); }
    int y(double lat) { return (int)Math.round(H/2-(lat-cy)*scale); }
    double[] position(GHPoint p) { return new double[]{(double)x(p.lon)/W,(double)y(p.lat)/H}; }
    void label(Graphics2D g,String name,int x,int y,int size,Color color) {
        g.setFont(new Font("SansSerif",Font.BOLD,size));
        int w=g.getFontMetrics().stringWidth(name);
        var r=new Rectangle(x-w/2-9,y-size-6,w+18,size+16);
        if (r.x<0 || r.y<0 || r.getMaxX()>W || r.getMaxY()>H) return;
        for (var other:labels) if (r.intersects(other)) return;
        labels.add(r);
        g.setColor(new Color(250,252,247,215));
        g.fillRoundRect(r.x,r.y,r.width,r.height,12,12);
        g.setColor(color);
        g.drawString(name,x-w/2,y);
    }
    Path2D line(PointList points) {
        var path=new Path2D.Float();
        for (int j=0;j<points.size();j++) {
            int x=x(points.getLon(j)),y=y(points.getLat(j));
            if (j==0) path.moveTo(x,y); else path.lineTo(x,y);
        }
        return path;
    }
    String draw(Path folder,GraphHopper graph,List<GHPoint> points,List<PointList> paths,boolean area,String[] colors) throws Exception {
        var canvas=new BufferedImage(W,H,BufferedImage.TYPE_INT_RGB);
        var g=canvas.createGraphics();
        g.setRenderingHint(RenderingHints.KEY_ANTIALIASING,RenderingHints.VALUE_ANTIALIAS_ON);
        g.setColor(new Color(0xe9efe6)); g.fillRect(0,0,W,H);
        for (var p:points) labels.add(new Rectangle(x(p.lon)-32,y(p.lat)-32,64,64));
        var streets=new LinkedHashMap<String,Point>();
        var levels=new Path2D.Float[]{new Path2D.Float(),new Path2D.Float(),new Path2D.Float()};
        var rc=graph.getEncodingManager().getEnumEncodedValue(RoadClass.KEY,RoadClass.class);
        var bg=graph.getBaseGraph();
        var box=new BBox(cx-W/2/sx,cx+W/2/sx,cy-H/2/scale,cy+H/2/scale);
        var drawn=new BitSet();
        graph.getLocationIndex().query(box,id->{
            if (drawn.get(id)) return;
            drawn.set(id);
            var road=bg.getEdgeIteratorState(id,Integer.MIN_VALUE);
            int level=switch (road.get(rc)) {
                case MOTORWAY,TRUNK,PRIMARY -> 2;
                case SECONDARY,TERTIARY -> 1;
                default -> 0;
            };
            if ((level==0 && scale<4800) || (level==1 && scale<840)) return;
            var geometry=road.fetchWayGeometry(FetchMode.ALL);
            levels[level].append(line(geometry),false);
            if (scale>17000 && road.getDistance()>95 && !road.getName().isBlank()) {
                int mid=geometry.size()/2;
                streets.putIfAbsent(road.getName(),new Point(x(geometry.getLon(mid)),y(geometry.getLat(mid))));
            }
        });
        var ink=new Color[]{Color.WHITE,new Color(0xfffcf4),new Color(0xf6d395)};
        for (int i=0;i<3;i++) {
            float w=(i+1)*(scale>9000 ? 3f : 1.15f);
            g.setStroke(new BasicStroke(w+1.5f)); g.setColor(new Color(0xd2dace)); g.draw(levels[i]);
            g.setStroke(new BasicStroke(w)); g.setColor(ink[i]); g.draw(levels[i]);
        }
        for (var route:paths) {
            var path=line(route);
            g.setStroke(new BasicStroke(16,BasicStroke.CAP_ROUND,BasicStroke.JOIN_ROUND)); g.setColor(Color.WHITE); g.draw(path);
            g.setStroke(new BasicStroke(10,BasicStroke.CAP_ROUND,BasicStroke.JOIN_ROUND)); g.setColor(new Color(0x09755b)); g.draw(path);
        }
        for (var row:Files.readAllLines(folder.resolve("places.tsv"))) {
            var a=row.split("\t");
            int size=Integer.parseInt(a[0]);
            if (size<24 && scale<3000 || size<21 && scale<8500) continue;
            label(g,a[3],x(Double.parseDouble(a[2])),y(Double.parseDouble(a[1])),size,new Color(0x435f53));
        }
        streets.forEach((name,at)->label(g,name,at.x,at.y,17,new Color(0x61746b)));
        for (int i=points.size()-1;i>=0;i--) {
            int x=x(points.get(i).lon), y=y(points.get(i).lat);
            boolean end=!area && i>colors.length;
            int r=area ? 15 : 29;
            g.setColor(Color.WHITE); g.fillOval(x-r-4,y-r-4,2*r+8,2*r+8);
            g.setColor(new Color(area ? 0x167550 : i==0 || end ? 0x214582 : Integer.parseInt(colors[i-1],16)));
            g.fillOval(x-r,y-r,2*r,2*r);
            if (!area) {
                String text=i==0 ? "S" : end ? "Z" : String.valueOf(i);
                g.setFont(new Font("SansSerif",Font.BOLD,29));
                g.setColor(Color.WHITE);
                g.drawString(text,x-g.getFontMetrics().stringWidth(text)/2,y+10);
            }
        }
        g.dispose();
        var bytes=new ByteArrayOutputStream();
        ImageIO.write(canvas,"png",bytes);
        return "data:image/png;base64,"+Base64.getEncoder().encodeToString(bytes.toByteArray());
    }
}
